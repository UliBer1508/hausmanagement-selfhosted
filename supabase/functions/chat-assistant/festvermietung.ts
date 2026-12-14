// Festvermietung für Max – reine Lese-Werkzeuge (14.12.2026)
// ---------------------------------------------------------------------------
// Bis hierhin kannte Max nur die Ferienvermietung (Buchungen, Reinigung,
// Wäsche). Uli: "Max sollte alles kennen, auch die festvermieteten Objekte."
//
// Datenquellen (alle nur gelesen, nichts wird geändert):
//   houses.tenant_info          Mieter, Miete, NK, Zahltag, Vertrag, Kaution
//   tenant_payments             Soll/Ist je Monat (payment_type rent|special)
//   tenant_rent_changes         Mietanpassungen
//   legal_cases(+_entries)      Rechtliches (Räumungsklage, Behörde …)
//   utility_statements/_costs   Nebenkosten
//   rental_inquiries/_offers/_contracts  "Wohnen auf Zeit" (Interessenten → Vertrag)
//   property_expenses           Objektausgaben aus Kontoauszügen (SQL 92)
//
// Datenschutz: Aus Mietverträgen gehen Ausweisnummer, Geburtsdatum,
// Staatsangehörigkeit und Anschrift NICHT an das Sprachmodell. Max braucht
// sie für keine Frage, und was nicht im Prompt steht, kann nicht abfließen.
//
// Max ist nur für Admins erreichbar (requireAdmin in index.ts).

// deno-lint-ignore-file no-explicit-any
type SB = any;

const today = () => new Date().toISOString().slice(0, 10);

const RENTAL_TYPE_LABEL: Record<string, string> = {
  tourist: 'Ferienvermietung',
  long_term: 'Festvermietung',
};
export const rentalTypeLabel = (t: string | null | undefined) => RENTAL_TYPE_LABEL[t || ''] || t || 'unbekannt';

async function loadHouses(sb: SB, houseName?: string, onlyLongTerm = true) {
  let q = sb.from('houses').select('id, name, address, rental_type, tenant_info').order('name');
  if (onlyLongTerm) q = q.eq('rental_type', 'long_term');
  if (houseName) q = q.ilike('name', `%${houseName}%`);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []) as any[];
}

function tenantFromInfo(ti: any) {
  if (!ti || !ti.tenant_name) return null;
  return {
    name: ti.tenant_name,
    email: ti.tenant_email || null,
    telefon: ti.tenant_phone || null,
    kaltmiete: ti.monthly_rent ?? null,
    nebenkosten_vorauszahlung: ti.additional_costs ?? null,
    zahltag: ti.payment_day ?? null,
    vertragsbeginn: ti.contract_start || null,
    vertragsende: ti.contract_end || null,
    mietende_vereinbart: ti.mietende || null,
    kaution: ti.deposit_amount ?? null,
    bedingung_fuer_verbleib: ti.stay_condition || null,
    notizen: ti.notes || null,
  };
}

// Vertragswerte ohne sensible Ausweisdaten
function contractValues(v: any) {
  if (!v) return null;
  return {
    mieter_name: v.mieter_name ?? null,
    mieter_email: v.mieter_email ?? null,
    mieter_telefon: v.mieter_telefon ?? null,
    beginn: v.beginn ?? null,
    ende: v.ende ?? null,
    dauer_monate: v.dauer_monate ?? null,
    kaution: v.kaution ?? null,
    nk_vorauszahlung: v.nk_vorauszahlung ?? null,
    zahltag: v.zahltag ?? null,
  };
}

// ---------------------------------------------------------------------------
// get_long_term_rentals – Gesamtbild je festvermietetem Objekt
// ---------------------------------------------------------------------------
export async function executeGetLongTermRentals(sb: SB, params: any) {
  try {
    const houses = await loadHouses(sb, params?.house_name);
    if (houses.length === 0) {
      return { success: true, data: [], message: 'Kein festvermietetes Objekt gefunden.' };
    }
    const ids = houses.map((h) => h.id);
    const [pay, changes, cases, stmts, contracts] = await Promise.all([
      sb.from('tenant_payments')
        .select('house_id, due_date, payment_date, amount, status, payment_type, days_late, notes')
        .in('house_id', ids)
        .order('due_date', { ascending: false }),
      sb.from('tenant_rent_changes')
        .select('house_id, effective_date, old_rent, new_rent, old_additional_costs, new_additional_costs, reason')
        .in('house_id', ids)
        .order('effective_date', { ascending: false }),
      sb.from('legal_cases')
        .select('id, house_id, title, case_type, status, next_hearing_date, court_or_authority, file_number')
        .in('house_id', ids)
        .neq('status', 'erledigt'),
      sb.from('utility_statements')
        .select('house_id, year, status, result, total_costs, tenant_share, prepayments, sent_at')
        .in('house_id', ids)
        .order('year', { ascending: false }),
      sb.from('rental_contracts')
        .select('house_id, status, sign_status, signed_at, tenant_signed_at, values, rental_offers(guest_name, move_in, duration_months, rent_month, utilities_month, deposit, status, is_test)')
        .in('house_id', ids)
        .order('created_at', { ascending: false }),
    ]);
    for (const r of [pay, changes, cases, stmts, contracts]) if (r.error) throw r.error;

    const t = today();
    const result = houses.map((h) => {
      const hp = (pay.data || []).filter((p: any) => p.house_id === h.id);
      const rent = hp.filter((p: any) => (p.payment_type || 'rent') === 'rent');
      const open = rent.filter((p: any) => p.status !== 'paid' && p.due_date <= t);
      const lastPaid = rent.find((p: any) => p.status === 'paid');
      const special = hp.filter((p: any) => p.payment_type === 'special');
      return {
        objekt: h.name,
        house_id: h.id,
        adresse: h.address || null,
        mieter: tenantFromInfo(h.tenant_info),
        mietzahlungen: {
          offen_faellig_anzahl: open.length,
          offen_faellig_summe: open.reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0),
          offene_monate: open.map((p: any) => ({
            faellig: p.due_date, betrag: p.amount, status: p.status, tage_verspaetet: p.days_late ?? null,
          })),
          letzte_bezahlte_miete: lastPaid
            ? { faellig: lastPaid.due_date, bezahlt_am: lastPaid.payment_date, betrag: lastPaid.amount, tage_verspaetet: lastPaid.days_late ?? null }
            : null,
          sonderzahlungen: special.slice(0, 5).map((p: any) => ({ datum: p.payment_date || p.due_date, betrag: p.amount, notiz: p.notes })),
        },
        letzte_mietanpassung: (changes.data || []).find((c: any) => c.house_id === h.id) || null,
        offene_rechtsfaelle: (cases.data || [])
          .filter((c: any) => c.house_id === h.id)
          .map((c: any) => ({ id: c.id, titel: c.title, art: c.case_type, status: c.status, naechster_termin: c.next_hearing_date, stelle: c.court_or_authority, aktenzeichen: c.file_number })),
        nebenkosten_letzte_abrechnung: (stmts.data || []).find((s: any) => s.house_id === h.id) || null,
        wohnen_auf_zeit_vertraege: (contracts.data || [])
          .filter((c: any) => c.house_id === h.id && !c.rental_offers?.is_test)
          .map((c: any) => ({
            vertrag_status: c.status,
            unterschrift_status: c.sign_status,
            mieter_unterschrieben_am: c.tenant_signed_at,
            werte: contractValues(c.values),
            angebot: c.rental_offers
              ? { name: c.rental_offers.guest_name, einzug: c.rental_offers.move_in, monate: c.rental_offers.duration_months, miete: c.rental_offers.rent_month, nk: c.rental_offers.utilities_month, kaution: c.rental_offers.deposit, status: c.rental_offers.status }
              : null,
          })),
      };
    });
    return { success: true, stand: t, data: result };
  } catch (e: any) {
    return { success: false, error: e?.message || String(e) };
  }
}

// ---------------------------------------------------------------------------
// search_tenant_payments – Mietzahlungen im Detail
// ---------------------------------------------------------------------------
export async function executeSearchTenantPayments(sb: SB, params: any) {
  try {
    const houses = await loadHouses(sb, params?.house_name);
    if (houses.length === 0) return { success: true, data: [], message: 'Kein festvermietetes Objekt gefunden.' };
    const names = new Map(houses.map((h) => [h.id, h.name]));
    let q = sb.from('tenant_payments')
      .select('house_id, due_date, payment_date, amount, allocated_amount, status, payment_type, payment_method, days_late, settled_by_allocation, notes')
      .in('house_id', houses.map((h) => h.id))
      .order('due_date', { ascending: false })
      .limit(Math.min(Number(params?.limit) || 36, 120));
    if (params?.year) q = q.gte('due_date', `${params.year}-01-01`).lte('due_date', `${params.year}-12-31`);
    if (params?.status && params.status !== 'all') {
      q = params.status === 'open' ? q.neq('status', 'paid') : q.eq('status', params.status);
    }
    if (params?.payment_type && params.payment_type !== 'all') q = q.eq('payment_type', params.payment_type);
    const { data, error } = await q;
    if (error) throw error;
    const rows = (data || []).map((p: any) => ({ objekt: names.get(p.house_id), ...p, house_id: undefined }));
    const sum = (f: (p: any) => boolean) => rows.filter(f).reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
    return {
      success: true,
      hinweis: 'payment_type rent = Monatsmiete (Soll), special = Sonderzahlung/Geldeingang, der offenen Mieten zugeordnet werden kann. Status paid = bezahlt, overdue = überfällig.',
      summen: { bezahlt: sum((p) => p.status === 'paid'), offen: sum((p) => p.status !== 'paid') },
      data: rows,
    };
  } catch (e: any) {
    return { success: false, error: e?.message || String(e) };
  }
}

// ---------------------------------------------------------------------------
// get_legal_cases – Rechtliches mit Fristen und Verlauf
// ---------------------------------------------------------------------------
export async function executeGetLegalCases(sb: SB, params: any) {
  try {
    const houses = await loadHouses(sb, params?.house_name, false);
    const names = new Map(houses.map((h) => [h.id, h.name]));
    let q = sb.from('legal_cases')
      .select('id, house_id, title, case_type, status, opponent, court_or_authority, file_number, lawyer_name, lawyer_contact, filed_date, served_date, next_hearing_date, summary')
      .order('updated_at', { ascending: false });
    if (params?.house_name) q = q.in('house_id', houses.map((h) => h.id));
    if (!params?.include_closed) q = q.neq('status', 'erledigt');
    if (params?.search) q = q.ilike('title', `%${params.search}%`);
    const { data: cases, error } = await q;
    if (error) throw error;
    if (!cases || cases.length === 0) return { success: true, data: [], message: 'Kein (offenes) Verfahren gefunden.' };

    const { data: entries, error: e2 } = await sb.from('legal_case_entries')
      .select('case_id, entry_type, subtype, entry_date, due_date, title, details, done, party, reference')
      .in('case_id', cases.map((c: any) => c.id))
      .order('entry_date', { ascending: false });
    if (e2) throw e2;

    const t = today();
    const cut = (s: string | null, n = 300) => (s && s.length > n ? s.slice(0, n) + ' …' : s);
    return {
      success: true,
      stand: t,
      data: cases.map((c: any) => {
        const ce = (entries || []).filter((e: any) => e.case_id === c.id);
        const offen = ce
          .filter((e: any) => !e.done && e.due_date)
          .sort((a: any, b: any) => (a.due_date < b.due_date ? -1 : 1));
        return {
          ...c,
          objekt: names.get(c.house_id) || null,
          summary: cut(c.summary, 600),
          offene_fristen_und_aufgaben: offen.map((e: any) => ({
            faellig: e.due_date, ueberfaellig: e.due_date < t, art: e.entry_type, titel: e.title, partei: e.party,
          })),
          letzte_eintraege: ce.slice(0, Number(params?.entries) || 8).map((e: any) => ({
            datum: e.entry_date, art: e.entry_type, unterart: e.subtype, titel: e.title, details: cut(e.details),
            erledigt: e.done, frist: e.due_date, partei: e.party, bezug: e.reference,
          })),
          eintraege_gesamt: ce.length,
        };
      }),
    };
  } catch (e: any) {
    return { success: false, error: e?.message || String(e) };
  }
}

// ---------------------------------------------------------------------------
// get_utility_statements – Nebenkosten je Objekt und Jahr
// ---------------------------------------------------------------------------
export async function executeGetUtilityStatements(sb: SB, params: any) {
  try {
    const houses = await loadHouses(sb, params?.house_name, false);
    const ids = houses.map((h) => h.id);
    const names = new Map(houses.map((h) => [h.id, h.name]));
    let sq = sb.from('utility_statements')
      .select('house_id, year, period_start, period_end, total_costs, tenant_share, prepayments, result, status, sent_at, kommentar')
      .in('house_id', ids)
      .order('year', { ascending: false });
    let cq = sb.from('utility_costs')
      .select('house_id, year, total_amount, utility_cost_categories(name)')
      .in('house_id', ids);
    if (params?.year) { sq = sq.eq('year', params.year); cq = cq.eq('year', params.year); }
    const [s, c] = await Promise.all([sq, cq]);
    if (s.error) throw s.error;
    if (c.error) throw c.error;

    const kosten: Record<string, any> = {};
    (c.data || []).forEach((k: any) => {
      const key = `${names.get(k.house_id)}|${k.year}`;
      kosten[key] = kosten[key] || { objekt: names.get(k.house_id), jahr: k.year, summe: 0, posten: [] as any[] };
      kosten[key].summe += Number(k.total_amount) || 0;
      kosten[key].posten.push({ kategorie: k.utility_cost_categories?.name || '?', betrag: k.total_amount });
    });
    return {
      success: true,
      hinweis: 'result > 0 = Nachzahlung des Mieters, < 0 = Guthaben. status draft = Entwurf, final = abgeschlossen.',
      abrechnungen: (s.data || []).map((r: any) => ({ objekt: names.get(r.house_id), ...r, house_id: undefined })),
      erfasste_kosten: Object.values(kosten),
    };
  } catch (e: any) {
    return { success: false, error: e?.message || String(e) };
  }
}

// ---------------------------------------------------------------------------
// search_rental_inquiries – "Wohnen auf Zeit": Interessenten, Angebote, Verträge
// ---------------------------------------------------------------------------
export async function executeSearchRentalInquiries(sb: SB, params: any) {
  try {
    const houses = await loadHouses(sb, params?.house_name, false);
    const names = new Map(houses.map((h) => [h.id, h.name]));
    let q = sb.from('rental_inquiries')
      .select('id, house_id, interested_house_ids, guest_name, guest_email, guest_phone, move_in, duration_months, persons, purpose, pets, status, kind, source, admin_note, created_at, rental_offers(id, rent_month, utilities_month, deposit, move_in, duration_months, valid_until, status, viewed_at, responded_at, guest_message, is_test, rental_contracts(status, sign_status, tenant_signed_at))')
      .or('is_test.is.null,is_test.eq.false')
      .order('created_at', { ascending: false })
      .limit(Math.min(Number(params?.limit) || 20, 50));
    if (params?.status && params.status !== 'all') q = q.eq('status', params.status);
    if (params?.name) q = q.ilike('guest_name', `%${params.name}%`);
    const { data, error } = await q;
    if (error) throw error;
    let rows = data || [];
    if (params?.house_name) {
      const ids = new Set(houses.map((h) => h.id));
      rows = rows.filter((r: any) => ids.has(r.house_id) || (r.interested_house_ids || []).some((i: string) => ids.has(i)));
    }
    return {
      success: true,
      data: rows.map((r: any) => ({
        name: r.guest_name, email: r.guest_email, telefon: r.guest_phone,
        objekt: names.get(r.house_id) || null,
        interessiert_an: (r.interested_house_ids || []).map((i: string) => names.get(i) || i),
        einzug: r.move_in, monate: r.duration_months, personen: r.persons, zweck: r.purpose, haustiere: r.pets,
        status: r.status, art: r.kind, quelle: r.source, notiz: r.admin_note, eingegangen: r.created_at,
        angebote: (r.rental_offers || []).filter((o: any) => !o.is_test).map((o: any) => ({
          miete: o.rent_month, nk: o.utilities_month, kaution: o.deposit, einzug: o.move_in, monate: o.duration_months,
          gueltig_bis: o.valid_until, status: o.status, angesehen: o.viewed_at, beantwortet: o.responded_at,
          nachricht_interessent: o.guest_message,
          vertrag: (o.rental_contracts || [])[0] || null,
        })),
      })),
    };
  } catch (e: any) {
    return { success: false, error: e?.message || String(e) };
  }
}

// ---------------------------------------------------------------------------
// get_property_expenses – Objektausgaben und Ergebnis je Objekt/Jahr (SQL 92)
// ---------------------------------------------------------------------------
export async function executeGetPropertyExpenses(sb: SB, params: any) {
  try {
    const year = Number(params?.year) || new Date().getFullYear();
    const houses = await loadHouses(sb, params?.house_name, false);
    const ids = houses.map((h) => h.id);
    const [ex, pay] = await Promise.all([
      sb.from('property_expenses')
        .select('house_id, booking_date, amount, art, tenant_name, counterparty, purpose, darlehen_zins, darlehen_tilgung, darlehen_restschuld, utility_cost_categories:nk_category_id(name)')
        .in('house_id', ids)
        .gte('booking_date', `${year}-01-01`).lte('booking_date', `${year}-12-31`)
        .order('booking_date'),
      sb.from('tenant_payments')
        .select('house_id, amount, allocated_amount, payment_type, status')
        .in('house_id', ids).eq('status', 'paid')
        .gte('payment_date', `${year}-01-01`).lte('payment_date', `${year}-12-31`),
    ]);
    if (ex.error) throw ex.error;
    if (pay.error) throw pay.error;
    const result = houses.map((h) => {
      const rows = (ex.data || []).filter((r: any) => r.house_id === h.id);
      // Eingang ohne Doppelzählung: Monatsmiete nur der nicht über Sonderzahlungen gedeckte Teil
      const einnahmen = (pay.data || []).filter((p: any) => p.house_id === h.id)
        .reduce((s: number, p: any) => s + (p.payment_type === 'special' ? Number(p.amount) : Number(p.amount) - Number(p.allocated_amount || 0)), 0);
      const proArt: Record<string, number> = {};
      let zins = 0; let tilgung = 0; let rest: number | null = null;
      rows.forEach((r: any) => {
        proArt[r.art] = (proArt[r.art] || 0) - Number(r.amount);
        if (r.art === 'darlehen') {
          zins += Number(r.darlehen_zins || 0); tilgung += Number(r.darlehen_tilgung || 0);
          if (r.darlehen_restschuld != null) rest = Number(r.darlehen_restschuld);
        }
      });
      const gesamt = Object.values(proArt).reduce((a, b) => a + b, 0);
      return {
        objekt: h.name,
        art: rentalTypeLabel(h.rental_type),
        jahr: year,
        mieteinnahmen: Math.round(einnahmen * 100) / 100,
        ausgaben_nach_art: proArt,
        ausgaben_gesamt: Math.round(gesamt * 100) / 100,
        darlehen: { zins, tilgung, restschuld_zuletzt: rest },
        aufwand_ohne_tilgung: Math.round((gesamt - tilgung) * 100) / 100,
        ergebnis: Math.round((einnahmen - (gesamt - tilgung)) * 100) / 100,
        buchungen: params?.details ? rows.map((r: any) => ({
          datum: r.booking_date, betrag: r.amount, art: r.art, mieter: r.tenant_name, an: r.counterparty, zweck: r.purpose,
          nk_kostenart: r.utility_cost_categories?.name ?? null,
        })) : undefined,
      };
    }).filter((x) => x.ausgaben_gesamt !== 0 || x.mieteinnahmen !== 0);
    return {
      success: true,
      hinweis: 'Ausgaben als positive Zahl; Erstattungen mindern sie. Ergebnis = Mieteinnahmen (Festvermietung) − Aufwand ohne Tilgung. Ferienbuchungen sind hier nicht enthalten (dafür get_revenue_stats). Quelle: übernommene Kontoauszüge.',
      data: result,
    };
  } catch (e: any) {
    return { success: false, error: e?.message || String(e) };
  }
}

// ---------------------------------------------------------------------------
// Tool-Definitionen (OpenAI-Format wie in index.ts)
// ---------------------------------------------------------------------------
export const FESTVERMIETUNG_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_long_term_rentals',
      description:
        "Gesamtbild der FESTVERMIETUNG (Dauermieter, Wohnen auf Zeit): je Objekt Mieter mit Kontakt, Kaltmiete, Nebenkosten-Vorauszahlung, Zahltag, Vertragsbeginn/-ende, Kaution, offene/überfällige Mieten, letzte bezahlte Miete, Sonderzahlungen, letzte Mietanpassung, offene Rechtsfälle, letzte Nebenkostenabrechnung und Wohnen-auf-Zeit-Verträge. Nutze es für Fragen wie 'Wie steht es um Winthirstraße?', 'Hat Frau Koch bezahlt?', 'Wer wohnt ab März im Venediger Chalet?', 'Welche Mieten sind offen?'. Reine Leseoperation.",
      parameters: {
        type: 'object',
        properties: {
          house_name: { type: 'string', description: "Teil des Objektnamens, z. B. 'Winthir', 'Falkensee', 'Venediger'. Leer = alle festvermieteten Objekte." },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_tenant_payments',
      description:
        "Mietzahlungen der Festvermietung im Detail (Soll je Monat und Geldeingänge). Für 'Welche Mieten kamen 2026 zu spät?', 'Zeig alle Zahlungen von Winthirstraße', 'Wie viel ist offen?'. Reine Leseoperation.",
      parameters: {
        type: 'object',
        properties: {
          house_name: { type: 'string', description: 'Teil des Objektnamens; leer = alle' },
          year: { type: 'number', description: 'Jahr der Fälligkeit, z. B. 2026' },
          status: { type: 'string', enum: ['all', 'open', 'paid', 'overdue', 'pending'], description: "open = alles nicht Bezahlte" },
          payment_type: { type: 'string', enum: ['all', 'rent', 'special'], description: 'rent = Monatsmiete, special = Sonderzahlung' },
          limit: { type: 'number', description: 'Max. Zeilen (Standard 36)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_legal_cases',
      description:
        "Rechtliche Verfahren je Objekt (Räumungsklage, Behörde/Bauamt, Gewährleistung …) mit Gericht/Behörde, Aktenzeichen, Anwalt, nächstem Termin, offenen Fristen/Aufgaben und den letzten Einträgen (Schriftsätze, Ereignisse, Beweise). Für 'Wie steht die Räumungsklage?', 'Welche Fristen laufen?', 'Was ist mit dem Bauamt?'. Reine Leseoperation. Keine Rechtsberatung – gib den Stand wieder.",
      parameters: {
        type: 'object',
        properties: {
          house_name: { type: 'string', description: 'Teil des Objektnamens; leer = alle Objekte' },
          search: { type: 'string', description: 'Teil des Verfahrenstitels' },
          include_closed: { type: 'boolean', description: 'Auch erledigte Verfahren (Standard: nein)' },
          entries: { type: 'number', description: 'Anzahl letzter Einträge je Verfahren (Standard 8)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_utility_statements',
      description:
        "Nebenkosten: Abrechnungen je Objekt und Jahr (Gesamtkosten, Mieteranteil, Vorauszahlungen, Ergebnis Nachzahlung/Guthaben, Status, versendet) und die erfassten Kostenposten. Reine Leseoperation.",
      parameters: {
        type: 'object',
        properties: {
          house_name: { type: 'string', description: 'Teil des Objektnamens; leer = alle' },
          year: { type: 'number', description: 'Abrechnungsjahr' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_rental_inquiries',
      description:
        "'Wohnen auf Zeit' (Festvermietung über die Website): Mietinteressenten mit Einzug, Dauer, Personen, Status, dazu Angebote (Miete, NK, Kaution, Status, Antwort) und Vertragsstand (versendet, vom Mieter unterschrieben). NICHT für Ferienbuchungsanfragen – dafür search_booking_inquiries. Reine Leseoperation.",
      parameters: {
        type: 'object',
        properties: {
          house_name: { type: 'string', description: 'Teil des Objektnamens' },
          name: { type: 'string', description: 'Name des Interessenten' },
          status: { type: 'string', description: "Status der Anfrage, z. B. new, contacted, offer, rejected; 'all' = alle" },
          limit: { type: 'number', description: 'Max. Anfragen (Standard 20)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_property_expenses',
      description:
        "Objektausgaben und Ergebnis je Objekt und Jahr: Instandhaltung, Sanierung, umlagefähige Nebenkosten, Darlehen (Zins, Tilgung, Restschuld), Erstattungen, dazu Mieteinnahmen und Ergebnis (Einnahmen − Aufwand ohne Tilgung). Für 'Was hat Berlin 2026 gekostet?', 'Wie hoch ist die Restschuld?', 'Was bleibt nach Ausgaben übrig?'. Reine Leseoperation.",
      parameters: {
        type: 'object',
        properties: {
          house_name: { type: 'string', description: 'Teil des Objektnamens; leer = alle' },
          year: { type: 'number', description: 'Jahr (Standard: aktuelles Jahr)' },
          details: { type: 'boolean', description: 'Einzelbuchungen mitliefern' },
        },
      },
    },
  },
];

export const FESTVERMIETUNG_TOOL_NAMES = new Set(FESTVERMIETUNG_TOOLS.map((t) => t.function.name));

export async function executeFestvermietungTool(sb: SB, name: string, args: any) {
  switch (name) {
    case 'get_long_term_rentals': return await executeGetLongTermRentals(sb, args);
    case 'search_tenant_payments': return await executeSearchTenantPayments(sb, args);
    case 'get_legal_cases': return await executeGetLegalCases(sb, args);
    case 'get_utility_statements': return await executeGetUtilityStatements(sb, args);
    case 'search_rental_inquiries': return await executeSearchRentalInquiries(sb, args);
    case 'get_property_expenses': return await executeGetPropertyExpenses(sb, args);
    default: return { success: false, error: `Unbekanntes Festvermietungs-Werkzeug: ${name}` };
  }
}
