import { useState, useEffect, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Building2, Save, Plus, Trash2, Calculator, FileSpreadsheet, ListPlus, SaveAll, Check } from 'lucide-react';
import { useHouses } from '@/hooks/useHouses';
import {
  useUtilitySettings,
  useUtilityCosts,
  useUtilityCostCategories,
  useSaveUtilityCost,
  useDeleteUtilityCost,
  useCreateUtilityCostCategory,
  calculateTenantShare,
  distributionKeyLabels,
  getCategoriesForHouse,
  UtilitySettings,
} from '@/hooks/useUtilityCosts';
import { toast } from 'sonner';
import ExcelUtilityImport from './ExcelUtilityImport';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';

const currentYear = new Date().getFullYear();

interface UtilityCostEntryProps {
  /** Fest vorgegebenes Haus (Haus-Dialog). Ohne Angabe: Objektauswahl wie im Mieter-Tab. */
  houseId?: string;
}

const UtilityCostEntry = ({ houseId }: UtilityCostEntryProps) => {
  const { data: houses } = useHouses({ rental_type: 'long_term' });
  const [pickedHouseId, setSelectedHouseId] = useState<string | null>(houseId ?? null);
  const selectedHouseId = houseId ?? pickedHouseId;
  // Standard: Vorjahr — abgerechnet wird das abgeschlossene Jahr (09.12.2026).
  const [selectedYear, setSelectedYear] = useState(currentYear - 1);

  const { data: settings } = useUtilitySettings(selectedHouseId);
  const { data: costs, isLoading: costsLoading } = useUtilityCosts(selectedHouseId, selectedYear);
  const { data: categories } = useUtilityCostCategories();
  const saveCost = useSaveUtilityCost();
  const deleteCost = useDeleteUtilityCost();
  const createCategory = useCreateUtilityCostCategory();
  // Kostenarten für dieses Haus: Land + gespeicherte Auswahl (SQL 67)
  const houseCategories = getCategoriesForHouse(categories, settings);

  const [editingCosts, setEditingCosts] = useState<Record<string, string>>({});
  const [savedIndicator, setSavedIndicator] = useState<Record<string, boolean>>({});
  const [newCategoryId, setNewCategoryId] = useState<string>('');
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [showAllCategories, setShowAllCategories] = useState(false);
  
  // State for new category dialog
  const [showNewCategoryDialog, setShowNewCategoryDialog] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDescription, setNewCategoryDescription] = useState('');
  const [newCategoryDistributionKey, setNewCategoryDistributionKey] = useState('wohnflaeche');

  // Debounce timers ref
  const debounceTimers = useRef<Record<string, NodeJS.Timeout>>({});

  // Cleanup debounce timers on unmount
  useEffect(() => {
    return () => {
      Object.values(debounceTimers.current).forEach(clearTimeout);
    };
  }, []);

  useEffect(() => {
    if (!houseId && houses?.length && !selectedHouseId) {
      setSelectedHouseId(houses[0].id);
    }
  }, [houseId, houses, selectedHouseId]);

  // Reset state when house or year changes
  useEffect(() => {
    setEditingCosts({});
    setSavedIndicator({});
    setShowAllCategories(false);
  }, [selectedHouseId, selectedYear]);

  // Merge DB values without overwriting manual input
  useEffect(() => {
    if (costs) {
      setEditingCosts(prev => {
        const newCosts = { ...prev };
        costs.forEach(c => {
          // Only set if not already manually entered
          if (!(c.category_id in newCosts) || newCosts[c.category_id] === '') {
            newCosts[c.category_id] = c.total_amount.toString();
          }
        });
        return newCosts;
      });
    }
  }, [costs]);

  // Auto-save with debounce
  const autoSaveCost = (categoryId: string, value: string) => {
    // Update local state immediately for UI responsiveness
    setEditingCosts(prev => ({ ...prev, [categoryId]: value }));
    setSavedIndicator(prev => ({ ...prev, [categoryId]: false }));

    // Clear existing timer
    if (debounceTimers.current[categoryId]) {
      clearTimeout(debounceTimers.current[categoryId]);
    }

    // Set new debounced save
    debounceTimers.current[categoryId] = setTimeout(() => {
      const amount = parseFloat(value);
      if (!isNaN(amount) && amount >= 0 && selectedHouseId) {
        const category = categories?.find(c => c.id === categoryId);
        saveCost.mutate({
          house_id: selectedHouseId,
          category_id: categoryId,
          year: selectedYear,
          total_amount: amount,
          distribution_key: category?.default_distribution_key || 'wohnflaeche',
        }, {
          onSuccess: () => {
            setSavedIndicator(prev => ({ ...prev, [categoryId]: true }));
            // Hide indicator after 2 seconds
            setTimeout(() => {
              setSavedIndicator(prev => ({ ...prev, [categoryId]: false }));
            }, 2000);
          }
        });
      }
    }, 500);
  };

  const handleAddCategory = () => {
    if (!newCategoryId || !selectedHouseId) return;

    const category = categories?.find(c => c.id === newCategoryId);
    if (!category) return;

    saveCost.mutate({
      house_id: selectedHouseId,
      category_id: newCategoryId,
      year: selectedYear,
      total_amount: 0,
      distribution_key: category.default_distribution_key,
    });

    setNewCategoryId('');
  };

  const handleDeleteCost = (costId: string) => {
    if (!selectedHouseId) return;
    deleteCost.mutate({ id: costId, houseId: selectedHouseId, year: selectedYear });
  };

  const handleShowAllCategories = () => {
    if (!categories) return;
    
    // Add all categories offered for this house that don't have costs yet
    const newEditingCosts = { ...editingCosts };
    houseCategories.forEach(cat => {
      if (!(cat.id in newEditingCosts)) {
        newEditingCosts[cat.id] = '';
      }
    });
    setEditingCosts(newEditingCosts);
    setShowAllCategories(true);
  };

  const handleCreateCategory = () => {
    if (!newCategoryName.trim()) {
      toast.error('Name ist erforderlich');
      return;
    }
    
    createCategory.mutate({
      name: newCategoryName.trim(),
      description: newCategoryDescription.trim() || null,
      default_distribution_key: newCategoryDistributionKey,
      // Neue Kostenart gilt für das Land des aktuellen Objekts
      country: settings?.country ?? null,
    }, {
      onSuccess: () => {
        setShowNewCategoryDialog(false);
        setNewCategoryName('');
        setNewCategoryDescription('');
        setNewCategoryDistributionKey('wohnflaeche');
      }
    });
  };

  const handleSaveAll = async () => {
    if (!selectedHouseId || !categories) return;

    const toSave = Object.entries(editingCosts)
      .filter(([_, value]) => value !== '' && parseFloat(value) > 0)
      .map(([categoryId, value]) => {
        const category = categories.find(c => c.id === categoryId);
        return {
          house_id: selectedHouseId,
          category_id: categoryId,
          year: selectedYear,
          total_amount: parseFloat(value),
          distribution_key: category?.default_distribution_key || 'wohnflaeche',
        };
      });

    if (toSave.length === 0) {
      toast.error('Keine Beträge zum Speichern');
      return;
    }

    let saved = 0;
    for (const cost of toSave) {
      try {
        await saveCost.mutateAsync(cost);
        saved++;
      } catch (e) {
        console.error('Error saving cost:', e);
      }
    }
    
    toast.success(`${saved} Kosten gespeichert`);
    setShowAllCategories(false);
  };

  const usedCategoryIds = new Set(costs?.map(c => c.category_id) || []);
  const availableCategories = houseCategories.filter(c => !usedCategoryIds.has(c.id));
  
  // Combine existing costs with all categories when showing all
  const displayCategories = showAllCategories ? houseCategories : [];

  const totalCosts = costs?.reduce((sum, c) => sum + c.total_amount, 0) || 0;
  const totalTenantShare = costs?.reduce((sum, c) => {
    if (!settings) return sum;
    const key = c.distribution_key || c.category?.default_distribution_key || 'wohnflaeche';
    const { share } = calculateTenantShare(c.total_amount, key, settings as UtilitySettings);
    return sum + share;
  }, 0) || 0;

  const years = Array.from({ length: 5 }, (_, i) => currentYear - i);

  if (!houseId && !houses?.length) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">
          Keine Festvermietungen vorhanden.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Filter */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-col sm:flex-row gap-4">
            {!houseId && (
            <div className="flex-1">
              <Select value={selectedHouseId || ''} onValueChange={setSelectedHouseId}>
                <SelectTrigger>
                  <Building2 className="h-4 w-4 mr-2" />
                  <SelectValue placeholder="Objekt wählen..." />
                </SelectTrigger>
                <SelectContent>
                  {houses?.map(house => (
                    <SelectItem key={house.id} value={house.id}>
                      {house.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            )}
            <div className="w-full sm:w-32">
              <Select value={selectedYear.toString()} onValueChange={(v) => setSelectedYear(parseInt(v))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {years.map(year => (
                    <SelectItem key={year} value={year.toString()}>
                      {year}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {selectedHouseId && !settings && (
        <Card className="border-amber-500/50 bg-amber-500/10">
          <CardContent className="py-4">
            <p className="text-sm text-amber-600">
              ⚠️ Bitte zuerst Gebäudedaten in den Einstellungen konfigurieren.
            </p>
          </CardContent>
        </Card>
      )}

      {selectedHouseId && settings && (
        <>
          {/* Kostentabelle */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Calculator className="h-5 w-5" />
                  Kosten {selectedYear}
                </CardTitle>
                <div className="flex flex-wrap gap-2">
                  <Button 
                    variant="outline" 
                    size="sm"
                    onClick={handleShowAllCategories}
                    disabled={showAllCategories}
                  >
                    <ListPlus className="h-4 w-4 mr-2" />
                    Alle Kategorien
                  </Button>
                  <Button 
                    variant="outline" 
                    size="sm"
                    onClick={() => setShowImportDialog(true)}
                  >
                    <FileSpreadsheet className="h-4 w-4 mr-2" />
                    Excel Import
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {costsLoading ? (
                <div className="text-muted-foreground py-4">Lade...</div>
              ) : (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Kostenart</TableHead>
                        <TableHead className="text-right">Gesamtkosten</TableHead>
                        <TableHead className="hidden text-center sm:table-cell">Verteilung</TableHead>
                        <TableHead className="hidden text-right sm:table-cell">Mieteranteil</TableHead>
                        <TableHead className="w-10 sm:w-24"></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {/* Existing costs */}
                      {costs?.map(cost => {
                        const key = cost.distribution_key || cost.category?.default_distribution_key || 'wohnflaeche';
                        const { share, percentage } = calculateTenantShare(
                          parseFloat(editingCosts[cost.category_id] || '0'),
                          key,
                          settings as UtilitySettings
                        );

                        return (
                          <TableRow key={cost.id}>
                            <TableCell className="font-medium">
                              {cost.category?.name || 'Unbekannt'}
                            </TableCell>
                            <TableCell className="px-1 text-right sm:px-4">
                              <div className="flex items-center justify-end gap-1 sm:gap-2">
                                <Input
                                  type="number"
                                  step="0.01"
                                  className="w-20 px-2 text-right sm:w-28 sm:px-3"
                                  value={editingCosts[cost.category_id] || ''}
                                  onChange={(e) => autoSaveCost(cost.category_id, e.target.value)}
                                />
                                <span className="text-muted-foreground">€</span>
                                {savedIndicator[cost.category_id] && (
                                  <Check className="h-4 w-4 text-green-500" />
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="hidden text-center text-sm text-muted-foreground sm:table-cell">
                              {percentage.toFixed(1)}% {distributionKeyLabels[key]?.split(' ')[0]}
                            </TableCell>
                            <TableCell className="hidden text-right font-medium sm:table-cell">
                              {share.toFixed(2)} €
                            </TableCell>
                            <TableCell className="px-0 sm:px-4">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="px-2 text-destructive"
                                onClick={() => handleDeleteCost(cost.id)}
                                disabled={deleteCost.isPending}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                      
                      {/* Show all categories (empty rows for input) */}
                      {showAllCategories && displayCategories
                        .filter(cat => !usedCategoryIds.has(cat.id))
                        .map(category => {
                          const key = category.default_distribution_key || 'wohnflaeche';
                          const amount = parseFloat(editingCosts[category.id] || '0');
                          const { share, percentage } = calculateTenantShare(
                            amount,
                            key,
                            settings as UtilitySettings
                          );

                          return (
                            <TableRow key={category.id} className="bg-muted/20">
                              <TableCell className="font-medium text-muted-foreground">
                                {category.name}
                              </TableCell>
                              <TableCell className="px-1 text-right sm:px-4">
                                <div className="flex items-center justify-end gap-1 sm:gap-2">
                                  <Input
                                    type="number"
                                    step="0.01"
                                    className="w-20 px-2 text-right sm:w-28 sm:px-3"
                                    placeholder="0,00"
                                    value={editingCosts[category.id] || ''}
                                    onChange={(e) => autoSaveCost(category.id, e.target.value)}
                                  />
                                  <span className="text-muted-foreground">€</span>
                                  {savedIndicator[category.id] && (
                                    <Check className="h-4 w-4 text-green-500" />
                                  )}
                                </div>
                              </TableCell>
                              <TableCell className="hidden text-center text-sm text-muted-foreground sm:table-cell">
                                {percentage.toFixed(1)}% {distributionKeyLabels[key]?.split(' ')[0]}
                              </TableCell>
                              <TableCell className="hidden text-right font-medium text-muted-foreground sm:table-cell">
                                {share.toFixed(2)} €
                              </TableCell>
                              <TableCell></TableCell>
                            </TableRow>
                          );
                        })}
                      
                      {/* Summenzeile */}
                      <TableRow className="bg-muted/50 font-semibold">
                        <TableCell>GESAMT</TableCell>
                        <TableCell className="text-right">{totalCosts.toFixed(2)} €</TableCell>
                        <TableCell className="hidden sm:table-cell"></TableCell>
                        <TableCell className="hidden text-right sm:table-cell">{totalTenantShare.toFixed(2)} €</TableCell>
                        <TableCell></TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                  
                  {/* Alle speichern Button wenn alle Kategorien angezeigt werden */}
                  {showAllCategories && (
                    <div className="flex justify-end gap-2 mt-4 pt-4 border-t">
                      <Button 
                        variant="outline" 
                        onClick={() => setShowAllCategories(false)}
                      >
                        Abbrechen
                      </Button>
                      <Button 
                        onClick={handleSaveAll}
                        disabled={saveCost.isPending}
                      >
                        <SaveAll className="h-4 w-4 mr-2" />
                        Alle speichern
                      </Button>
                    </div>
                  )}

                  {/* Neue Kostenart hinzufügen */}
                  <div className="flex flex-wrap gap-2 mt-4 pt-4 border-t">
                    {availableCategories.length > 0 ? (
                      <>
                        <Select value={newCategoryId} onValueChange={setNewCategoryId}>
                          <SelectTrigger className="min-w-[180px] flex-1">
                            <SelectValue placeholder="Kostenart hinzufügen..." />
                          </SelectTrigger>
                          <SelectContent>
                            {availableCategories.map(cat => (
                              <SelectItem key={cat.id} value={cat.id}>
                                {cat.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button onClick={handleAddCategory} disabled={!newCategoryId || saveCost.isPending}>
                          <Plus className="h-4 w-4 mr-2" />
                          Hinzufügen
                        </Button>
                      </>
                    ) : (
                      <div className="flex-1 text-sm text-muted-foreground">
                        Alle Kostenarten wurden bereits hinzugefügt
                      </div>
                    )}
                    <Button 
                      variant="outline" 
                      onClick={() => setShowNewCategoryDialog(true)}
                    >
                      <Plus className="h-4 w-4 mr-2" />
                      Neue Kostenart
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* Excel Import Dialog */}
          <ExcelUtilityImport
            open={showImportDialog}
            onOpenChange={setShowImportDialog}
            houseId={selectedHouseId}
            year={selectedYear}
            categories={categories || []}
            houseName={houses?.find(h => h.id === selectedHouseId)?.name || ''}
          />
        </>
      )}

      {/* Neue Kostenart Dialog */}
      <Dialog open={showNewCategoryDialog} onOpenChange={setShowNewCategoryDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Neue Kostenart erstellen</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="cat-name">Name *</Label>
              <Input
                id="cat-name"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="z.B. Hausstrom"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cat-desc">Beschreibung (optional)</Label>
              <Input
                id="cat-desc"
                value={newCategoryDescription}
                onChange={(e) => setNewCategoryDescription(e.target.value)}
                placeholder="z.B. Strom für Gemeinschaftsbereiche"
              />
            </div>
            <div className="space-y-2">
              <Label>Verteilerschlüssel</Label>
              <Select value={newCategoryDistributionKey} onValueChange={setNewCategoryDistributionKey}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {/* Schlüssel müssen zu calculateTenantShare passen — vorher
                      stand hier '70_30', das dort unbekannt ist (→ 100 %). */}
                  {Object.entries(distributionKeyLabels).map(([key, label]) => (
                    <SelectItem key={key} value={key}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowNewCategoryDialog(false)}>
              Abbrechen
            </Button>
            <Button onClick={handleCreateCategory} disabled={createCategory.isPending || !newCategoryName.trim()}>
              Erstellen
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default UtilityCostEntry;
