import { HugeiconsIcon } from '@hugeicons/react-native';
import { Add01Icon, Delete02Icon, Remove01Icon, Tag01Icon } from '@hugeicons/core-free-icons';
import { Input, PressableFeedback, useThemeColor } from 'heroui-native';
import { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import {
  VERTICAL_REGISTRY,
  getCatalogFieldsForVertical,
  getDefaultItemTypeForVertical,
  type MerchantVertical,
  type VerticalFieldDef,
} from '@org/constants';
import { Button } from 'heroui-native/button';
import { VerticalActionPanel } from '../orders/vertical-action-panel';
import { SegmentedControl } from '../primitives/segmented-control';
import { SelectField } from '../primitives/select-field';

export interface ComboItemInput {
  catalogItemId?: string;
  name: string;
  quantity: number;
  unitLabel?: string;
}

export interface ExistingStoreItemOption {
  id: string;
  name: string;
  basePrice?: string | number;
  unitLabel?: string | null;
  isCombo?: boolean;
}

export interface ItemFormValues {
  name: string;
  price: number;
  itemType: 'food' | 'grocery' | 'product' | 'home_food';
  description: string;
  stockQuantity: number;
  compareAtPrice?: number;
  isCombo?: boolean;
  comboItems?: ComboItemInput[];
  extraFieldValues?: Record<string, string | number | boolean>;
}

export interface ItemFormProps {
  initialValues?: Partial<ItemFormValues>;
  onSubmit: (values: ItemFormValues) => void | Promise<void>;
  isSubmitting?: boolean;
  storeBusinessType?: string | null;
  existingStoreItems?: ExistingStoreItemOption[];
  enableComboMode?: boolean;
  vertical?: MerchantVertical;
  extraFields?: readonly VerticalFieldDef[];
}

const GROCERY_STORE_BUSINESS_TYPES = new Set([
  'independent_store',
  'individual_seller',
  'brand',
  'multi_branch',
  'grocery',
]);

const QUICK_UNIT_PRESETS = ['500 g', '1 kg', '500 ml', '1 L', '1 pack'] as const;

export function isGroceryStoreBusinessType(businessType?: string | null): boolean {
  if (!businessType) return false;
  return GROCERY_STORE_BUSINESS_TYPES.has(businessType.trim().toLowerCase());
}

function parseOptionalPositiveNumber(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const parsed = Number.parseFloat(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return undefined;
  return parsed;
}

function parseItemPrice(value?: string | number): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

function formatCompactAmount(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

export function ItemForm({
  initialValues,
  onSubmit,
  isSubmitting = false,
  storeBusinessType,
  existingStoreItems = [],
  enableComboMode = false,
  vertical,
  extraFields,
}: ItemFormProps) {
  const [accent, danger, foreground, success] = useThemeColor([
    'accent',
    'danger',
    'foreground',
    'success',
  ]);
  const isGroceryStore = isGroceryStoreBusinessType(storeBusinessType);
  const resolvedExtraFields = useMemo(
    () =>
      (extraFields ?? (vertical ? getCatalogFieldsForVertical(vertical) : [])).filter(
        (field) => field.key !== 'stockQuantity',
      ),
    [extraFields, vertical],
  );

  const [name, setName] = useState(initialValues?.name ?? '');
  const [price, setPrice] = useState(
    initialValues?.price !== undefined ? String(initialValues.price) : '',
  );
  const [compareAtPrice, setCompareAtPrice] = useState(
    initialValues?.compareAtPrice !== undefined ? String(initialValues.compareAtPrice) : '',
  );
  const [compareAtTouched, setCompareAtTouched] = useState(
    initialValues?.compareAtPrice !== undefined,
  );
  const [itemType, setItemType] = useState<ItemFormValues['itemType']>(
    initialValues?.itemType ??
      (vertical ? getDefaultItemTypeForVertical(vertical) : isGroceryStore ? 'grocery' : 'food'),
  );
  const [itemTypeTouched, setItemTypeTouched] = useState(Boolean(initialValues?.itemType));
  const [extraValues, setExtraValues] = useState<Record<string, string | number | boolean>>(() => {
    const initial: Record<string, string | number | boolean> = {
      ...initialValues?.extraFieldValues,
    };
    const fields = extraFields ?? (vertical ? getCatalogFieldsForVertical(vertical) : []);
    for (const field of fields) {
      if (
        field.key !== 'stockQuantity' &&
        field.required &&
        field.type === 'select' &&
        field.options?.[0] &&
        initial[field.key] === undefined
      ) {
        initial[field.key] = field.options[0].value;
      }
    }
    return initial;
  });
  const [description, setDescription] = useState(initialValues?.description ?? '');
  const [stockQuantity, setStockQuantity] = useState(String(initialValues?.stockQuantity ?? '20'));
  const [isCombo, setIsCombo] = useState(Boolean(initialValues?.isCombo));
  const [comboItems, setComboItems] = useState<ComboItemInput[]>(() =>
    (initialValues?.comboItems ?? []).map((entry) => {
      const normalized: ComboItemInput = {
        name: entry.name,
        quantity: Math.max(1, Math.floor(entry.quantity || 1)),
      };
      if (entry.catalogItemId) {
        normalized.catalogItemId = entry.catalogItemId;
      }
      if (entry.unitLabel) {
        normalized.unitLabel = entry.unitLabel;
      }
      return normalized;
    }),
  );

  const [storeItemSearch, setStoreItemSearch] = useState('');
  const [showAllStoreItems, setShowAllStoreItems] = useState(false);
  const [customItemName, setCustomItemName] = useState('');
  const [customItemQty, setCustomItemQty] = useState('1');
  const [customItemUnit, setCustomItemUnit] = useState('');

  useEffect(() => {
    if (!itemTypeTouched && vertical) {
      const next = getDefaultItemTypeForVertical(vertical);
      if (itemType !== next) setItemType(next);
      return;
    }
    if (!itemTypeTouched && isGroceryStore && itemType !== 'grocery') {
      setItemType('grocery');
    }
  }, [isGroceryStore, itemType, itemTypeTouched, vertical]);

  const showComboToggle =
    isGroceryStore || itemType === 'grocery' || enableComboMode || Boolean(initialValues?.isCombo);

  const selectableStoreItems = useMemo(() => {
    const query = storeItemSearch.trim().toLowerCase();
    return existingStoreItems.filter((item) => {
      if (item.isCombo) return false;
      if (!query) return true;
      return item.name.toLowerCase().includes(query);
    });
  }, [existingStoreItems, storeItemSearch]);

  const visibleStoreItems = useMemo(
    () => (showAllStoreItems ? selectableStoreItems : selectableStoreItems.slice(0, 6)),
    [selectableStoreItems, showAllStoreItems],
  );

  const storeItemPriceMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of existingStoreItems) {
      const parsed = parseItemPrice(item.basePrice);
      if (parsed !== null) {
        map.set(item.id, parsed);
      }
    }
    return map;
  }, [existingStoreItems]);

  const selectedCatalogItemsSum = useMemo(() => {
    let total = 0;
    for (const entry of comboItems) {
      if (!entry.catalogItemId) continue;
      const unitPrice = storeItemPriceMap.get(entry.catalogItemId);
      if (unitPrice !== undefined) {
        total += unitPrice * entry.quantity;
      }
    }
    return Math.round(total * 100) / 100;
  }, [comboItems, storeItemPriceMap]);

  useEffect(() => {
    if (!isCombo || compareAtTouched) return;
    if (selectedCatalogItemsSum > 0) {
      setCompareAtPrice(formatCompactAmount(selectedCatalogItemsSum));
    } else {
      setCompareAtPrice('');
    }
  }, [compareAtTouched, isCombo, selectedCatalogItemsSum]);

  const totalComboUnits = useMemo(
    () => comboItems.reduce((sum, entry) => sum + entry.quantity, 0),
    [comboItems],
  );

  const parsedPrice = parseOptionalPositiveNumber(price);
  const parsedCompareAt = parseOptionalPositiveNumber(compareAtPrice);

  const savingsInfo = useMemo(() => {
    if (
      parsedPrice === undefined ||
      parsedCompareAt === undefined ||
      parsedPrice <= 0 ||
      parsedCompareAt <= parsedPrice
    ) {
      return null;
    }
    const saved = parsedCompareAt - parsedPrice;
    const pct = Math.round((saved / parsedCompareAt) * 100);
    return {
      savedLabel: formatCompactAmount(saved),
      percent: pct,
    };
  }, [parsedCompareAt, parsedPrice]);

  const handleModeChange = (mode: 'single' | 'combo') => {
    const nextIsCombo = mode === 'combo';
    setIsCombo(nextIsCombo);
    if (nextIsCombo && itemType !== 'grocery') {
      setItemType('grocery');
      setItemTypeTouched(true);
    }
  };

  const handleAdjustStoreItemQty = (storeItem: ExistingStoreItemOption, delta: number) => {
    setComboItems((prev) => {
      const idx = prev.findIndex((entry) => entry.catalogItemId === storeItem.id);
      if (idx === -1) {
        if (delta <= 0) return prev;
        return [
          ...prev,
          {
            catalogItemId: storeItem.id,
            name: storeItem.name,
            quantity: delta,
            ...(storeItem.unitLabel ? { unitLabel: storeItem.unitLabel } : {}),
          },
        ];
      }
      const nextQty = prev[idx].quantity + delta;
      if (nextQty <= 0) {
        return prev.filter((_, i) => i !== idx);
      }
      return prev.map((entry, i) =>
        i === idx
          ? {
              catalogItemId: entry.catalogItemId,
              name: entry.name,
              quantity: nextQty,
              unitLabel: entry.unitLabel,
            }
          : entry,
      );
    });
  };

  const handleAdjustComboIndexQty = (index: number, delta: number) => {
    setComboItems((prev) => {
      const target = prev[index];
      if (!target) return prev;
      const nextQty = target.quantity + delta;
      if (nextQty <= 0) {
        return prev.filter((_, i) => i !== index);
      }
      return prev.map((entry, i) =>
        i === index
          ? {
              catalogItemId: entry.catalogItemId,
              name: entry.name,
              quantity: nextQty,
              unitLabel: entry.unitLabel,
            }
          : entry,
      );
    });
  };

  const handleAddCustomComboItem = () => {
    const trimmedName = customItemName.trim();
    const parsedQty = Math.max(1, Number.parseInt(customItemQty, 10) || 1);
    const trimmedUnit = customItemUnit.trim();
    if (!trimmedName) return;

    setComboItems((prev) => {
      const existingIdx = prev.findIndex(
        (entry) =>
          !entry.catalogItemId &&
          entry.name.toLowerCase() === trimmedName.toLowerCase() &&
          (entry.unitLabel ?? '').toLowerCase() === trimmedUnit.toLowerCase(),
      );
      if (existingIdx !== -1) {
        return prev.map((entry, i) =>
          i === existingIdx
            ? {
                catalogItemId: entry.catalogItemId,
                name: entry.name,
                quantity: entry.quantity + parsedQty,
                unitLabel: entry.unitLabel,
              }
            : entry,
        );
      }
      return [
        ...prev,
        {
          name: trimmedName,
          quantity: parsedQty,
          ...(trimmedUnit ? { unitLabel: trimmedUnit } : {}),
        },
      ];
    });

    setCustomItemName('');
    setCustomItemQty('1');
    setCustomItemUnit('');
  };

  const isSubmitDisabled =
    isSubmitting || !name.trim() || parsedPrice === undefined || (isCombo && totalComboUnits < 2);

  return (
    <View className="gap-3">
      {showComboToggle ? (
        <View className="gap-1.5">
          <Text className="text-xs font-medium text-muted">Listing Mode</Text>
          <SegmentedControl<'single' | 'combo'>
            value={isCombo ? 'combo' : 'single'}
            onChange={handleModeChange}
            options={[
              { value: 'single', label: 'Single Item' },
              { value: 'combo', label: 'Grocery Combo' },
            ]}
          />
        </View>
      ) : null}

      <View className="gap-1">
        <Text className="text-xs font-medium text-muted">
          {isCombo ? 'Combo Pack Name' : 'Item Name'}
        </Text>
        <Input
          value={name}
          onChangeText={setName}
          placeholder={
            isCombo
              ? 'Daily Essentials Combo'
              : isGroceryStore || itemType === 'grocery'
                ? 'Basmati Rice (5 kg)'
                : 'Masala Dosa'
          }
          className="min-h-11 rounded-xl border border-border bg-surface px-3 text-sm text-foreground"
        />
      </View>

      <View className="flex-row gap-2">
        <View className="flex-1 gap-1">
          <Text className="text-xs font-medium text-muted">
            {isCombo ? 'Combo Price (INR)' : 'Price (INR)'}
          </Text>
          <Input
            value={price}
            onChangeText={setPrice}
            keyboardType="numeric"
            placeholder={isCombo ? 'Combo Price' : 'Price (INR)'}
            className="min-h-11 rounded-xl border border-border bg-surface px-3 text-sm text-foreground"
          />
        </View>
        <View className="w-28 gap-1">
          <Text className="text-xs font-medium text-muted">Stock</Text>
          <Input
            value={stockQuantity}
            onChangeText={setStockQuantity}
            keyboardType="numeric"
            placeholder="Stock"
            className="min-h-11 rounded-xl border border-border bg-surface px-3 text-sm text-foreground"
          />
        </View>
      </View>

      <View className="gap-1.5">
        <View className="flex-row items-center justify-between gap-2">
          <Text className="text-xs font-medium text-muted">Compare-At / MRP Price (optional)</Text>
          {isCombo && selectedCatalogItemsSum > 0 && compareAtTouched ? (
            <PressableFeedback
              onPress={() => {
                setCompareAtTouched(false);
                setCompareAtPrice(formatCompactAmount(selectedCatalogItemsSum));
              }}
              accessibilityRole="button"
              accessibilityLabel="Use sum of selected items"
              className="rounded-full bg-accent/10 px-2.5 py-0.5"
            >
              <Text className="text-[11px] font-semibold text-accent">
                Use items sum (₹{formatCompactAmount(selectedCatalogItemsSum)})
              </Text>
            </PressableFeedback>
          ) : null}
        </View>
        <Input
          value={compareAtPrice}
          onChangeText={(val) => {
            setCompareAtTouched(true);
            setCompareAtPrice(val);
          }}
          keyboardType="numeric"
          placeholder={isCombo ? 'Original MRP / combined value (INR)' : 'Original MRP (INR)'}
          className="min-h-11 rounded-xl border border-border bg-surface px-3 text-sm text-foreground"
        />
        {savingsInfo ? (
          <View className="flex-row items-center gap-1.5 self-start rounded-full border border-success/30 bg-success/10 px-3 py-1">
            <HugeiconsIcon icon={Tag01Icon} size={13} color={success} />
            <Text className="text-xs font-bold text-success">
              Save ₹{savingsInfo.savedLabel} · {savingsInfo.percent}% off
            </Text>
          </View>
        ) : null}
      </View>

      <SelectField
        label="Item Type"
        value={itemType}
        onChange={(next) => {
          setItemType(next);
          setItemTypeTouched(true);
          if (next !== 'grocery' && !isGroceryStore && isCombo) {
            setIsCombo(false);
          }
        }}
        options={[
          { label: 'Food', value: 'food' },
          { label: 'Home Food', value: 'home_food' },
          { label: 'Grocery', value: 'grocery' },
          { label: 'Product', value: 'product' },
        ]}
      />

      <View className="gap-1">
        <Text className="text-xs font-medium text-muted">Description</Text>
        <Input
          value={description}
          onChangeText={setDescription}
          placeholder={isCombo ? 'Combo pack details (optional)' : 'Description (optional)'}
          className="min-h-11 rounded-xl border border-border bg-surface px-3 text-sm text-foreground"
        />
      </View>

      {isCombo ? (
        <View className="gap-3 rounded-2xl border border-border bg-surface p-3.5">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-1 gap-0.5">
              <Text className="text-sm font-bold text-foreground">Included Combo Items</Text>
              <Text className="text-xs text-muted">
                Pick existing store items or add custom items (minimum 2 units).
              </Text>
            </View>
            <View
              className={`rounded-full px-2.5 py-1 ${
                totalComboUnits >= 2 ? 'bg-success/15' : 'bg-warning/15'
              }`}
            >
              <Text
                className={`text-[11px] font-bold ${
                  totalComboUnits >= 2 ? 'text-success' : 'text-warning'
                }`}
              >
                {comboItems.length} items · {totalComboUnits} units
              </Text>
            </View>
          </View>

          {existingStoreItems.some((item) => !item.isCombo) ? (
            <View className="gap-2 rounded-2xl border border-border bg-background p-3">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-xs font-semibold text-foreground">
                  Quick-pick from your catalog
                </Text>
                {selectableStoreItems.length > 6 ? (
                  <PressableFeedback
                    onPress={() => setShowAllStoreItems((prev) => !prev)}
                    accessibilityRole="button"
                    className="rounded-full px-2 py-0.5"
                  >
                    <Text className="text-xs font-semibold text-accent">
                      {showAllStoreItems
                        ? 'Show fewer'
                        : `Show all (${selectableStoreItems.length})`}
                    </Text>
                  </PressableFeedback>
                ) : null}
              </View>

              {existingStoreItems.length > 4 ? (
                <Input
                  value={storeItemSearch}
                  onChangeText={setStoreItemSearch}
                  placeholder="Filter store items..."
                  className="min-h-10 rounded-xl border border-border bg-surface px-3 text-xs text-foreground"
                />
              ) : null}

              {visibleStoreItems.length === 0 ? (
                <Text className="text-xs text-muted">No matching catalog items.</Text>
              ) : (
                <View className="gap-2">
                  {visibleStoreItems.map((storeItem) => {
                    const selectedEntry = comboItems.find(
                      (entry) => entry.catalogItemId === storeItem.id,
                    );
                    const qty = selectedEntry?.quantity ?? 0;
                    const itemPrice = parseItemPrice(storeItem.basePrice);

                    return (
                      <View
                        key={storeItem.id}
                        className="flex-row items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-2"
                      >
                        <View className="flex-1 gap-0.5">
                          <Text className="text-xs font-semibold text-foreground" numberOfLines={1}>
                            {storeItem.name}
                          </Text>
                          <View className="flex-row items-center gap-2">
                            {itemPrice !== null ? (
                              <Text className="text-[11px] font-semibold text-accent">
                                ₹{formatCompactAmount(itemPrice)}
                              </Text>
                            ) : null}
                            {storeItem.unitLabel ? (
                              <Text className="text-[11px] text-muted">{storeItem.unitLabel}</Text>
                            ) : null}
                          </View>
                        </View>

                        {qty > 0 ? (
                          <View className="flex-row items-center gap-1 rounded-full border border-accent/25 bg-accent/10 p-0.5">
                            <PressableFeedback
                              onPress={() => handleAdjustStoreItemQty(storeItem, -1)}
                              accessibilityRole="button"
                              accessibilityLabel={`Remove one ${storeItem.name}`}
                              className="h-7 w-7 items-center justify-center rounded-full bg-surface"
                            >
                              <HugeiconsIcon icon={Remove01Icon} size={14} color={accent} />
                            </PressableFeedback>
                            <Text className="min-w-6 text-center text-xs font-extrabold text-foreground">
                              {qty}
                            </Text>
                            <PressableFeedback
                              onPress={() => handleAdjustStoreItemQty(storeItem, 1)}
                              accessibilityRole="button"
                              accessibilityLabel={`Add one more ${storeItem.name}`}
                              className="h-7 w-7 items-center justify-center rounded-full bg-accent"
                            >
                              <HugeiconsIcon icon={Add01Icon} size={14} color="#FFFFFF" />
                            </PressableFeedback>
                          </View>
                        ) : (
                          <PressableFeedback
                            onPress={() => handleAdjustStoreItemQty(storeItem, 1)}
                            accessibilityRole="button"
                            accessibilityLabel={`Add ${storeItem.name} to combo`}
                            className="min-h-8 items-center justify-center rounded-full border border-accent/30 bg-accent/10 px-3"
                          >
                            <Text className="text-xs font-bold text-accent">+ Add</Text>
                          </PressableFeedback>
                        )}
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          ) : null}

          <View className="gap-2 rounded-2xl border border-border bg-background p-3">
            <Text className="text-xs font-semibold text-foreground">Add Custom Item</Text>
            <Input
              value={customItemName}
              onChangeText={setCustomItemName}
              placeholder="Item name (e.g. Organic Toor Dal)"
              className="min-h-10 rounded-xl border border-border bg-surface px-3 text-xs text-foreground"
            />
            <View className="flex-row gap-2">
              <Input
                value={customItemQty}
                onChangeText={setCustomItemQty}
                keyboardType="numeric"
                placeholder="Qty"
                className="min-h-10 w-20 rounded-xl border border-border bg-surface px-3 text-xs text-foreground"
              />
              <Input
                value={customItemUnit}
                onChangeText={setCustomItemUnit}
                placeholder="Unit (e.g. 1 kg, 500 ml)"
                className="min-h-10 flex-1 rounded-xl border border-border bg-surface px-3 text-xs text-foreground"
              />
              <Button
                size="sm"
                variant="secondary"
                className="min-h-10 rounded-xl px-3"
                isDisabled={!customItemName.trim()}
                onPress={handleAddCustomComboItem}
              >
                <Button.Label>Add</Button.Label>
              </Button>
            </View>
            <View className="flex-row flex-wrap gap-1.5">
              {QUICK_UNIT_PRESETS.map((preset) => {
                const active = customItemUnit.trim() === preset;
                return (
                  <PressableFeedback
                    key={preset}
                    onPress={() => setCustomItemUnit(preset)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    className={`rounded-full border px-2.5 py-1 ${
                      active ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                    }`}
                  >
                    <Text
                      className={`text-[11px] font-medium ${active ? 'text-accent' : 'text-muted'}`}
                    >
                      {preset}
                    </Text>
                  </PressableFeedback>
                );
              })}
            </View>
          </View>

          {comboItems.length > 0 ? (
            <View className="gap-2">
              <Text className="text-xs font-semibold text-muted">Selected in this combo</Text>
              {comboItems.map((entry, idx) => (
                <View
                  key={`${entry.catalogItemId ?? 'custom'}-${entry.name}-${entry.unitLabel ?? ''}-${idx}`}
                  className="flex-row items-center justify-between gap-2 rounded-2xl border border-border bg-background px-3 py-2"
                >
                  <View className="flex-1 gap-0.5">
                    <Text className="text-xs font-bold text-foreground" numberOfLines={1}>
                      {entry.name}
                    </Text>
                    <View className="flex-row flex-wrap items-center gap-1.5">
                      {entry.unitLabel ? (
                        <View className="rounded-full bg-surface px-2 py-0.5">
                          <Text className="text-[10px] font-semibold text-muted">
                            {entry.unitLabel}
                          </Text>
                        </View>
                      ) : null}
                      <Text className="text-[10px] text-muted">
                        {entry.catalogItemId ? 'Catalog item' : 'Custom item'}
                      </Text>
                    </View>
                  </View>

                  <View className="flex-row items-center gap-1.5">
                    <View className="flex-row items-center gap-1 rounded-full border border-border bg-surface p-0.5">
                      <PressableFeedback
                        onPress={() => handleAdjustComboIndexQty(idx, -1)}
                        accessibilityRole="button"
                        accessibilityLabel={`Decrease ${entry.name} quantity`}
                        className="h-7 w-7 items-center justify-center rounded-full"
                      >
                        <HugeiconsIcon icon={Remove01Icon} size={14} color={foreground} />
                      </PressableFeedback>
                      <Text className="min-w-5 text-center text-xs font-bold text-foreground">
                        {entry.quantity}
                      </Text>
                      <PressableFeedback
                        onPress={() => handleAdjustComboIndexQty(idx, 1)}
                        accessibilityRole="button"
                        accessibilityLabel={`Increase ${entry.name} quantity`}
                        className="h-7 w-7 items-center justify-center rounded-full"
                      >
                        <HugeiconsIcon icon={Add01Icon} size={14} color={foreground} />
                      </PressableFeedback>
                    </View>
                    <PressableFeedback
                      onPress={() =>
                        setComboItems((prev) => prev.filter((_, itemIdx) => itemIdx !== idx))
                      }
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${entry.name} from combo`}
                      className="h-7 w-7 items-center justify-center rounded-full bg-danger/10"
                    >
                      <HugeiconsIcon icon={Delete02Icon} size={14} color={danger} />
                    </PressableFeedback>
                  </View>
                </View>
              ))}
            </View>
          ) : null}

          {totalComboUnits < 2 ? (
            <Text className="text-xs font-medium text-warning">
              Add at least 2 total item units to save a Grocery Combo.
            </Text>
          ) : null}
        </View>
      ) : null}

      {resolvedExtraFields.length > 0 ? (
        <VerticalActionPanel
          title={`${vertical ? VERTICAL_REGISTRY[vertical].shortLabel : 'Additional'} Details`}
          fields={resolvedExtraFields}
          values={extraValues}
          disabled={isSubmitting}
          onChange={(key, value) => setExtraValues((prev) => ({ ...prev, [key]: value }))}
        />
      ) : null}

      <Button
        isDisabled={isSubmitDisabled}
        onPress={() =>
          onSubmit({
            name: name.trim(),
            price: parsedPrice ?? 0,
            itemType: isCombo ? 'grocery' : itemType,
            description: description.trim(),
            stockQuantity: Number.parseInt(stockQuantity, 10) || 0,
            ...(parsedCompareAt !== undefined ? { compareAtPrice: parsedCompareAt } : {}),
            isCombo,
            ...(isCombo ? { comboItems } : {}),
            ...(Object.keys(extraValues).length > 0 ? { extraFieldValues: extraValues } : {}),
          })
        }
      >
        <Button.Label>
          {isSubmitting ? 'Saving...' : isCombo ? 'Save Grocery Combo' : 'Save Item'}
        </Button.Label>
      </Button>
    </View>
  );
}
