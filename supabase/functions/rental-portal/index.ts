/**
 * rental-portal — öffentliche Schnittstelle „Wohnen auf Zeit“ (NEU 18.11.2026, SQL 72/73).
 *
 * Wird von der Website steinbockchalets.com (Kunde, NICHT angemeldet) und von DB-Triggern
 * (pg_net) aufgerufen. Deshalb verify_jwt = false; die Berechtigung ergibt sich aus dem
 * Angebots-Token (64 Zeichen Zufall) bzw. — bei notify — daraus, dass nur bestehende,
 * noch nicht gemeldete Zeilen gemeldet werden.
 *
 * Aktionen:
 *   notify            {kind: inquiry|response|application, id}  → E-Mail an Uli, je Ereignis einmal
 *   submitApplication {token, data}                             → Selbstauskunft speichern
 *   uploadSession     {token, kind, fileName, size}             → Upload-Adresse (OneDrive)
 *   uploadComplete    {token, kind, itemId}                     → Dokument registrieren + verknüpfen
 *   getContract       {token}                                   → Vertrag zur Online-Unterschrift (SQL 79)
 *   signContract      {token, input, signature, checks}         → Mieter unterschreibt (SQL 79)
 *
 * Online-Unterschrift (30.11.2026, SQL 79): Die Hausverwaltung legt beim „Zur Unterschrift senden“
 * den fertigen Vertragstext mit Markern ⟦mieter_…⟧ in rental_contracts.tenant_sections ab. Die
 * Website zeigt ihn, der Mieter trägt seine Angaben ein, lädt die Passkopie hoch (uploadSession,
 * Art „id“) und unterschreibt. signContract setzt die Angaben HIER (eine Stelle) in den Text ein,
 * rechnet den Prüfwert (SHA-256) und speichert Unterschrift + Nachweis. Freigabe und PDF macht Uli
 * in der Hausverwaltung (RentalContractSigning).
 *
 * Unterlagen landen in der Dokumentenverwaltung: Typ „Mieterunterlagen“, Ordner
 *   <Ablageort des Hauses für Mieterunterlagen>/<Name (Datum)>
 * bzw. ohne festgelegten Ablageort DokumentManagement/<Hausordner>/Mieterunterlagen/<Name (Datum)>.
 * Der OneDrive-Token verlässt die Function nie (wie onedrive-api).
 *
 * SICHERHEIT:
 *   - Uploads nur für freigegebene Angebote (nicht Entwurf/zurückgezogen); nach Ablauf nur
 *     noch, wenn angenommen. Höchstens MAX_DATEIEN je Angebot, MAX_BYTES je Datei, nur
 *     PDF/Bilder.
 *   - uploadComplete registriert nur Dateien, die im Ordner DIESES Angebots liegen.
 *   - Mails gehen ausschließlich an EMPFAENGER — nie an eine Adresse aus dem Request.
 *   - Keine Personendaten in Logs.
 */

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import {
  corsHeaders,
  serviceClient,
  getAccessToken,
  graph,
  ensureFolderPath,
  OneDriveAuthError,
} from "../_shared/onedrive.ts";

const EMPFAENGER = "steinbockchalets@gmail.com";
const APP_URL = "https://hausmanagement.steinbockchalets-charge.com";
const MAX_DATEIEN = 15;
const MAX_BYTES = 20 * 1024 * 1024;
const ENDUNGEN = ["pdf", "jpg", "jpeg", "png", "heic", "heif", "webp"];
const ARTEN: Record<string, string> = {
  id: "Ausweis",
  income: "Einkommensnachweis",
  self: "Selbstauskunft",
  other: "Sonstiges",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

// Pfadtrenner und in OneDrive verbotene Zeichen entfernen
const sauber = (s: string) => s.replace(/[\\/:*?"<>|#%]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

const datumDE = (iso: string | null | undefined) => {
  if (!iso) return "–";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}.${m}.${y}`;
};

const euro = (n: number | null | undefined) =>
  new Intl.NumberFormat("de-AT", { style: "currency", currency: "EUR" }).format(Number(n ?? 0));

type Sb = ReturnType<typeof serviceClient>;

/** Angebot zum Token, das der Kunde sehen darf (wie get_rental_offer). */
async function angebotZuToken(sb: Sb, token: unknown) {
  if (typeof token !== "string" || token.length < 32) return null;
  const { data } = await sb
    .from("rental_offers")
    .select("*, houses(id, name)")
    .eq("token", token)
    .in("status", ["released", "viewed", "accepted", "question"])
    .maybeSingle();
  return data;
}

const darfHochladen = (o: any) =>
  o.status === "accepted" || o.valid_until >= new Date().toISOString().slice(0, 10);

/** Ordner für die Unterlagen dieses Angebots; legt ihn an, merkt den Ablageort des Hauses. */
async function unterlagenOrdner(sb: Sb, token: string, o: any): Promise<{ folderId: string; path: string; typeId: string }> {
  const { data: typ } = await sb.from("document_types").select("id").ilike("name", "mieterunterlagen").maybeSingle();
  if (!typ) throw new Error("Dokumenttyp Mieterunterlagen fehlt (SQL 73).");

  const { data: ort } = await sb
    .from("document_locations")
    .select("onedrive_path")
    .eq("entity_type", "haus").eq("entity_id", o.house_id).eq("document_type_id", typ.id)
    .maybeSingle();

  let basis: string;
  if (ort?.onedrive_path) {
    basis = ort.onedrive_path;
  } else {
    // Hausordner aus einem anderen Ablageort des Hauses ableiten („DokumentManagement / Venediger / …“)
    const { data: andere } = await sb
      .from("document_locations").select("onedrive_path")
      .eq("entity_type", "haus").eq("entity_id", o.house_id);
    const treffer = (andere ?? [])
      .map((a: any) => String(a.onedrive_path ?? "").split("/").map((s) => s.trim()))
      .find((teile: string[]) => teile[0]?.toLowerCase() === "dokumentmanagement" && teile[1]);
    const hausOrdner = treffer ? treffer[1] : sauber(o.houses?.name ?? "Haus");
    basis = `DokumentManagement / ${hausOrdner} / Mieterunterlagen`;
    const basisId = await ensureFolderPath(token, basis);
    // Ablageort merken, damit „Dokumente“ in der Hausverwaltung denselben Ordner vorschlägt
    await sb.from("document_locations").upsert(
      { entity_type: "haus", entity_id: o.house_id, document_type_id: typ.id, onedrive_item_id: basisId, onedrive_path: basis },
      { onConflict: "entity_type,entity_id,document_type_id" },
    );
  }

  const unter = sauber(`${o.guest_name} (${String(o.created_at).slice(0, 10)})`);
  const path = `${basis} / ${unter}`;
  const folderId = await ensureFolderPath(token, path);
  return { folderId, path, typeId: typ.id };
}

/* ---------------------------------------------------------- Online-Unterschrift (SQL 79) */

/** Felder, die der Mieter selbst einträgt — Marker im Text: ⟦schluessel⟧ */
const MIETER_FELDER = [
  "mieter_name", "mieter_geburtsdatum", "mieter_staatsangehoerigkeit", "mieter_ausweis",
  "mieter_anschrift", "mieter_email", "mieter_telefon", "weitere_bewohner",
] as const;
type MieterInput = Record<(typeof MIETER_FELDER)[number], string>;

/** Marker ⟦…⟧ durch die Angaben ersetzen (je Sprache; Geburtsdatum TT.MM.JJJJ, keine Mitbewohner = keine/none). */
const mieterEinsetzen = (text: string, input: MieterInput, lang: "de" | "en") =>
  text.replace(/⟦(\w+)⟧/g, (_m, key: string) => {
    const v = String((input as Record<string, string>)[key] ?? "").trim();
    if (key === "mieter_geburtsdatum") return v ? datumDE(v) : "–";
    if (key === "weitere_bewohner") return v || (lang === "de" ? "keine" : "none");
    return v || "–";
  });

// deno-lint-ignore no-explicit-any
function vertragEinsetzen(c: any, input: MieterInput) {
  // deno-lint-ignore no-explicit-any
  const bi = (x: any) => ({ ...x, de: mieterEinsetzen(String(x.de ?? ""), input, "de"), en: mieterEinsetzen(String(x.en ?? ""), input, "en") });
  return {
    ...c,
    subtitle: mieterEinsetzen(String(c.subtitle ?? ""), input, "de"),
    // deno-lint-ignore no-explicit-any
    sections: (c.sections ?? []).map((s: any) => ({ ...s, paragraphs: (s.paragraphs ?? []).map(bi) })),
  };
}

async function sha256(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Vertrag zum Angebot, der zur Online-Unterschrift freigegeben ist. */
// deno-lint-ignore no-explicit-any
async function vertragZurUnterschrift(sb: Sb, o: any) {
  const { data } = await sb.from("rental_contracts")
    .select("id, house_id, status, sign_status, sign_sent_at, tenant_sections, tenant_input, tenant_signed_at, inventory, values")
    .eq("offer_id", o.id).neq("status", "cancelled").not("sign_status", "is", null)
    .order("created_at", { ascending: false }).limit(1);
  return (data ?? [])[0] ?? null;
}

/** Vom Kunden hochgeladene Ausweis-Dateien zu diesem Angebot (nur Namen). */
// deno-lint-ignore no-explicit-any
async function ausweisDateien(sb: Sb, o: any): Promise<string[]> {
  const { data } = await sb.from("document_links").select("documents(file_name)")
    .eq("entity_type", "mietangebot").eq("entity_id", o.id);
  // deno-lint-ignore no-explicit-any
  return (data ?? []).map((l: any) => String(l.documents?.file_name ?? "")).filter((n: string) => n.startsWith(`${ARTEN.id} - `));
}

async function mail(sb: Sb, betreff: string, text: string) {
  const { data, error } = await sb.functions.invoke("send-guest-email", {
    body: { recipients: [{ email: EMPFAENGER }], subjectTemplate: betreff, bodyTemplate: text },
  });
  if (error || (data && data.sent !== 1)) {
    throw new Error(`Mail fehlgeschlagen: ${error ? String(error) : JSON.stringify(data?.failed ?? data)}`);
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  let action = "";
  try {
    const p = await req.json();
    action = p.action ?? "";
    const sb = serviceClient();

    // ---- E-Mail an Uli (von den DB-Triggern) ---------------------------------
    if (action === "notify") {
      const { kind, id } = p;
      if (typeof id !== "string") return json({ error: "id fehlt" }, 400);

      if (kind === "inquiry") {
        const { data: a } = await sb.from("rental_inquiries").select("*, houses(name)").eq("id", id).maybeSingle();
        if (!a || a.notified_at) return json({ skipped: true });
        // SQL 77: Vormerkung (Warteliste) für ein vermietetes Haus — eigener Betreff, weniger Felder.
        if (a.kind === "waitlist") {
          const { data: weitere } = a.interested_house_ids?.length
            ? await sb.from("houses").select("name").in("id", a.interested_house_ids)
            : { data: [] as { name: string }[] };
          await mail(sb, `Neue Vormerkung (Warteliste) – ${a.houses?.name ?? ""}`, [
            `Neue Vormerkung über steinbockchalets.com (das Haus ist zur Zeit vermietet)`,
            ``,
            `Haus: ${a.houses?.name ?? "–"}`,
            `Name: ${a.guest_name}`,
            `E-Mail: ${a.guest_email}`,
            `Telefon: ${a.guest_phone}`,
            `Frühester Einzug: ${a.move_in ? datumDE(a.move_in) : "offen"}`,
            `Personen: ${a.persons}${a.pets ? " (mit Haustier)" : ""}`,
            `Interesse auch an: ${(weitere ?? []).map((h: { name: string }) => h.name).join(", ") || "–"}`,
            a.message ? `\nNachricht:\n${a.message}` : ``,
            ``,
            `Hausverwaltung → Mieter → Interessenten (Filter „Warteliste“): ${APP_URL}`,
          ].join("\n"));
          await sb.from("rental_inquiries").update({ notified_at: new Date().toISOString() }).eq("id", id);
          return json({ sent: true });
        }
        await mail(sb, `Neue Mietanfrage Wohnen auf Zeit – ${a.houses?.name ?? ""}`, [
          `Neue Mietanfrage über steinbockchalets.com`,
          ``,
          `Haus: ${a.houses?.name ?? "–"}`,
          `Name: ${a.guest_name}`,
          `E-Mail: ${a.guest_email}`,
          `Telefon: ${a.guest_phone}`,
          `Einzug: ${datumDE(a.move_in)}`,
          `Dauer: ${a.duration_months ? `${a.duration_months} Monate` : "länger / offen"}`,
          `Personen: ${a.persons}${a.pets ? " (mit Haustier)" : ""}`,
          `Anlass: ${a.purpose ?? "–"}${a.purpose_detail ? ` – ${a.purpose_detail}` : ""}`,
          `Anmeldung Gemeinde zugesagt: ${a.registration_confirmed ? "ja" : "nein"}`,
          a.message ? `\nNachricht:\n${a.message}` : ``,
          ``,
          `Hausverwaltung → Mieter → Interessenten: ${APP_URL}`,
        ].join("\n"));
        await sb.from("rental_inquiries").update({ notified_at: new Date().toISOString() }).eq("id", id);
        return json({ sent: true });
      }

      if (kind === "response") {
        const { data: o } = await sb.from("rental_offers").select("*, houses(name)").eq("id", id).maybeSingle();
        if (!o || !o.responded_at) return json({ skipped: true });
        if (o.response_notified_at && o.response_notified_at >= o.responded_at) return json({ skipped: true });
        const angenommen = o.status === "accepted";
        await mail(sb, `${angenommen ? "Angebot ANGENOMMEN" : "Rückfrage zum Angebot"} – ${o.guest_name}, ${o.houses?.name ?? ""}`, [
          angenommen ? `${o.guest_name} hat das Angebot angenommen.` : `${o.guest_name} hat eine Rückfrage zum Angebot.`,
          ``,
          `Haus: ${o.houses?.name ?? "–"}`,
          `Miete: ${euro(o.rent_month)} + Nebenkosten ${euro(o.utilities_month)} · Kaution ${euro(o.deposit)}`,
          `Einzug: ${datumDE(o.move_in)} · Dauer: ${o.duration_months ? `${o.duration_months} Monate` : "offen"}`,
          o.guest_message ? `\nNachricht des Kunden:\n${o.guest_message}` : ``,
          ``,
          angenommen ? `Nächste Schritte: Selbstauskunft/Unterlagen abwarten, Mietvertrag, dann „Als Mieter übernehmen“.` : ``,
          `Hausverwaltung → Mieter → Interessenten: ${APP_URL}`,
        ].join("\n"));
        await sb.from("rental_offers").update({ response_notified_at: new Date().toISOString() }).eq("id", id);
        return json({ sent: true });
      }

      if (kind === "application") {
        const { data: s } = await sb.from("rental_applications").select("*, rental_offers(guest_name, houses(name))").eq("id", id).maybeSingle();
        if (!s || s.notified_at) return json({ skipped: true });
        await mail(sb, `Selbstauskunft eingegangen – ${s.full_name}`, [
          `${s.full_name} hat die Selbstauskunft ausgefüllt (${s.rental_offers?.houses?.name ?? ""}).`,
          `Unterlagen und Angaben: Hausverwaltung → Mieter → Interessenten → Angebot öffnen.`,
          APP_URL,
        ].join("\n"));
        await sb.from("rental_applications").update({ notified_at: new Date().toISOString() }).eq("id", id);
        return json({ sent: true });
      }

      return json({ error: "unbekannte Art" }, 400);
    }

    // ---- ab hier: Kunde mit Angebots-Token -----------------------------------
    const o = await angebotZuToken(sb, p.token);
    if (!o) return json({ error: "not_found" }, 404);

    if (action === "submitApplication") {
      const d = p.data ?? {};
      const txt = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
      const zahl = (v: unknown) => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? null : Number(v));
      if (!txt(d.full_name, 120) || d.consent_privacy !== true) return json({ error: "invalid" }, 400);
      const zeile = {
        offer_id: o.id,
        full_name: txt(d.full_name, 120),
        birth_date: /^\d{4}-\d{2}-\d{2}$/.test(String(d.birth_date ?? "")) ? d.birth_date : null,
        current_address: txt(d.current_address, 300),
        occupation: txt(d.occupation, 120),
        employer: txt(d.employer, 160),
        employed_since: txt(d.employed_since, 40),
        net_income_month: zahl(d.net_income_month),
        adults: zahl(d.adults),
        children: zahl(d.children),
        pets: txt(d.pets, 200),
        previous_landlord: txt(d.previous_landlord, 200),
        no_debt_enforcement: d.no_debt_enforcement === true,
        consent_privacy: true,
        remarks: txt(d.remarks, 2000),
      };
      // Eine Selbstauskunft je Angebot; erneutes Absenden überschreibt (Korrektur durch den Kunden).
      const { error } = await sb.from("rental_applications").upsert(zeile, { onConflict: "offer_id" });
      if (error) throw error;
      return json({ ok: true });
    }

    if (action === "uploadSession" || action === "uploadComplete") {
      if (!darfHochladen(o)) return json({ error: "expired" }, 403);
      const art = ARTEN[p.kind] ? p.kind : "other";
      const token = await getAccessToken(sb);
      const ordner = await unterlagenOrdner(sb, token, o);

      if (action === "uploadSession") {
        const name = String(p.fileName ?? "");
        const endung = name.split(".").pop()?.toLowerCase() ?? "";
        if (!ENDUNGEN.includes(endung)) return json({ error: "type" }, 400);
        if (!(Number(p.size) > 0) || Number(p.size) > MAX_BYTES) return json({ error: "size" }, 400);
        const { count } = await sb.from("document_links").select("id", { count: "exact", head: true })
          .eq("entity_type", "mietangebot").eq("entity_id", o.id);
        if ((count ?? 0) >= MAX_DATEIEN) return json({ error: "too_many" }, 400);

        const dateiname = `${ARTEN[art]} - ${sauber(o.guest_name)} - ${sauber(name.replace(/\.[^.]+$/, ""))}.${endung}`;
        const session = await graph(
          token,
          `/me/drive/items/${ordner.folderId}:/${encodeURIComponent(dateiname)}:/createUploadSession`,
          { method: "POST", body: JSON.stringify({ item: { "@microsoft.graph.conflictBehavior": "rename", name: dateiname } }) },
        );
        return json({ uploadUrl: session.uploadUrl });
      }

      // uploadComplete
      const itemId = String(p.itemId ?? "");
      if (!itemId) return json({ error: "itemId fehlt" }, 400);
      const item = await graph(token, `/me/drive/items/${itemId}?$select=id,name,size,webUrl,file,parentReference`);
      if (item?.parentReference?.id !== ordner.folderId) return json({ error: "wrong_folder" }, 403);

      const { data: dok, error: e1 } = await sb.from("documents").insert({
        file_name: item.name,
        mime_type: item.file?.mimeType ?? null,
        size_bytes: item.size ?? null,
        document_type_id: ordner.typeId,
        house_id: o.house_id,
        onedrive_item_id: item.id,
        onedrive_drive_id: item.parentReference?.driveId ?? null,
        onedrive_web_url: item.webUrl,
        onedrive_path: ordner.path,
        note: `${ARTEN[art]} – Mietinteressent ${o.guest_name} (Wohnen auf Zeit, vom Kunden hochgeladen)`,
      }).select("id").single();
      if (e1) throw e1;
      const { error: e2 } = await sb.from("document_links").insert({
        document_id: dok.id, entity_type: "mietangebot", entity_id: o.id, position: 2,
      });
      if (e2) throw e2;
      return json({ ok: true });
    }

    if (action === "getContract") {
      const c = await vertragZurUnterschrift(sb, o);
      if (!c) return json({ available: false });
      const { data: h } = await sb.from("rental_contract_house_data")
        .select("landlord_name, energy_hwb, energy_fgee, energy_class, energy_issued_on")
        .eq("house_id", c.house_id).maybeSingle();
      return json({
        available: true,
        sign_status: c.sign_status,
        signed_at: c.tenant_signed_at,
        contract: c.tenant_sections,
        // Vorbelegung: was Uli schon eingetragen hat (Name aus dem Angebot), bzw. die Angaben nach der Unterschrift
        input: c.tenant_input ?? { mieter_name: c.values?.mieter_name ?? o.guest_name },
        landlord_name: h?.landlord_name ?? null,
        energy: h ? { hwb: h.energy_hwb, fgee: h.energy_fgee, class: h.energy_class, issued_on: h.energy_issued_on } : null,
        // deno-lint-ignore no-explicit-any
        inventory: (c.inventory ?? []).map((i: any) => ({ name: i.name, quantity: i.quantity, location: i.location })),
        id_documents: await ausweisDateien(sb, o),
      });
    }

    if (action === "signContract") {
      const c = await vertragZurUnterschrift(sb, o);
      if (!c) return json({ error: "not_available" }, 404);
      if (c.sign_status !== "sent") return json({ error: "already_signed" }, 409);
      const d = p.input ?? {};
      const txt = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
      const input: MieterInput = {
        mieter_name: txt(d.mieter_name, 120),
        mieter_geburtsdatum: /^\d{4}-\d{2}-\d{2}$/.test(String(d.mieter_geburtsdatum ?? "")) ? String(d.mieter_geburtsdatum) : "",
        mieter_staatsangehoerigkeit: txt(d.mieter_staatsangehoerigkeit, 80),
        mieter_ausweis: txt(d.mieter_ausweis, 60),
        mieter_anschrift: txt(d.mieter_anschrift, 300),
        mieter_email: txt(d.mieter_email, 160),
        mieter_telefon: txt(d.mieter_telefon, 60),
        weitere_bewohner: txt(d.weitere_bewohner, 300),
      };
      const pflicht = MIETER_FELDER.filter((k) => k !== "weitere_bewohner" && !input[k]);
      if (pflicht.length || input.mieter_name.length < 3 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.mieter_email)) {
        return json({ error: "invalid", fields: pflicht }, 400);
      }
      const checks = p.checks ?? {};
      if (checks.read !== true || checks.energy !== true) return json({ error: "checks" }, 400);
      const signature = String(p.signature ?? "");
      if (!signature.startsWith("data:image/png;base64,") || signature.length < 2000 || signature.length > 400000) {
        return json({ error: "signature" }, 400);
      }
      const ausweis = await ausweisDateien(sb, o);
      if (!ausweis.length) return json({ error: "id_missing" }, 400);

      const fertig = vertragEinsetzen(c.tenant_sections, input);
      const jetzt = new Date().toISOString();
      // Prüfwert über genau den Text, die Beträge und die Angaben, die unterschrieben wurden
      const hash = await sha256(JSON.stringify({ contract: fertig, input }));
      const meta = {
        server_time: jetzt,
        ip: (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null,
        user_agent: (req.headers.get("user-agent") ?? "").slice(0, 300) || null,
        language: o.language,
        hash_sha256: hash,
        read_confirmed: true,
        energy_confirmed: true,
        id_documents: ausweis,
        offer_token_suffix: String(p.token).slice(-6),
      };
      const { data: upd, error } = await sb.from("rental_contracts").update({
        tenant_input: input, tenant_signature: signature, tenant_signed_at: jetzt,
        tenant_signed_meta: meta, tenant_sections: fertig, sign_status: "signed_by_tenant",
      }).eq("id", c.id).eq("sign_status", "sent").select("id");
      if (error) throw error;
      if (!upd?.length) return json({ error: "already_signed" }, 409);

      try {
        await mail(sb, `Mietvertrag UNTERSCHRIEBEN – ${input.mieter_name}, ${o.houses?.name ?? ""}`, [
          `${input.mieter_name} hat den Mietvertrag online unterschrieben (${o.houses?.name ?? ""}).`,
          `Zeitpunkt: ${new Date(jetzt).toLocaleString("de-AT", { timeZone: "Europe/Vienna" })}`,
          `Prüfwert: ${hash}`,
          ``,
          `Bitte Angaben und Passkopie prüfen und „Freigeben“:`,
          `Hausverwaltung → Häuser → ${o.houses?.name ?? ""} → Mietvertrag, oder Mieter → Interessenten.`,
          APP_URL,
        ].join("\n"));
      } catch (e) {
        // Unterschrift ist gespeichert; die Mail ist nur Hinweis
        console.error("rental-portal [signContract] Mail:", e instanceof Error ? e.message : String(e));
      }
      return json({ ok: true, signed_at: jetzt, hash });
    }

    return json({ error: `Unbekannte Aktion: ${action}` }, 400);
  } catch (e) {
    console.error(`rental-portal [${action}]:`, e instanceof Error ? e.message : String(e));
    if (e instanceof OneDriveAuthError) return json({ error: "storage_unavailable" }, 503);
    return json({ error: "server" }, 500);
  }
});
