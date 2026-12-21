import type { ReactNode } from 'react';
import {
  Alert,
  Button,
  Card,
  Chip,
  Input,
  Label,
  PressableFeedback,
  TextField,
} from 'heroui-native';
import { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import {
  ALL_MERCHANT_VERTICALS,
  MERCHANT_BUSINESS_TYPES,
  MERCHANT_VERTICALS,
  VERTICAL_REGISTRY,
  inferDefaultVerticalsForBusinessType,
  resolveRequiredKycDocuments,
  toggleVerticalSelection,
  type MerchantBusinessType,
  type MerchantVerticalSelection,
  type MerchantVerticalSubType,
} from '@org/constants';
import { SelectField } from '../primitives/select-field';

export interface BusinessFormValues {
  ownerName: string;
  businessName: string;
  businessType: MerchantBusinessType;
  verticals?: MerchantVerticalSelection[];
}

export interface VerticalSelectionStepProps {
  value: MerchantVerticalSelection[];
  onChange: (next: MerchantVerticalSelection[]) => void;
  onContinue: () => void;
  isSubmitting?: boolean;
}

/**
 * Step 1 of Merchant Onboarding: 2x2 grid of HeroUI Cards for choosing
 * one or more business service verticals (Food, Grocery, Laundry, Parcel).
 */
export function VerticalSelectionStep({
  value,
  onChange,
  onContinue,
  isSubmitting = false,
}: VerticalSelectionStepProps) {
  return (
    <View className="gap-4">
      <View className="gap-1">
        <Text className="text-base font-bold text-foreground">Select Your Business Type</Text>
        <Text className="text-xs text-muted">
          Choose one or more services your store offers.
        </Text>
      </View>

      <View className="flex-row flex-wrap justify-between gap-y-3">
        {ALL_MERCHANT_VERTICALS.map((vertical) => {
          const def = VERTICAL_REGISTRY[vertical];
          const isSelected = value.some((entry) => entry.verticalType === vertical);
          return (
            <PressableFeedback
              key={vertical}
              className="w-[48%]"
              onPress={() => onChange(toggleVerticalSelection(value, vertical))}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isSelected }}
              accessibilityLabel={def.shortLabel}
            >
              <Card
                className={`min-h-32 justify-between gap-2 rounded-3xl border p-4 ${
                  isSelected ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                }`}
              >
                <Card.Header className="flex-row items-center justify-between gap-2 p-0">
                  <Card.Title className="text-base font-bold text-foreground">
                    {def.shortLabel}
                  </Card.Title>
                  <Chip
                    size="sm"
                    variant={isSelected ? 'primary' : 'secondary'}
                    color={isSelected ? 'accent' : 'default'}
                  >
                    <Chip.Label>{isSelected ? '✓' : '+'}</Chip.Label>
                  </Chip>
                </Card.Header>
                <Card.Body className="p-0">
                  <Card.Description className="text-xs text-muted" numberOfLines={3}>
                    {def.description}
                  </Card.Description>
                </Card.Body>
              </Card>
            </PressableFeedback>
          );
        })}
      </View>

      <Button isDisabled={isSubmitting || value.length === 0} onPress={onContinue}>
        <Button.Label>Continue</Button.Label>
      </Button>
    </View>
  );
}

export interface VerticalDetailStepProps {
  vertical: MerchantVerticalSelection;
  serviceIndex: number;
  totalServices: number;
  showAccountFields: boolean;
  ownerName: string;
  ownerPhotoSlot?: ReactNode;
  businessName: string;
  businessType: MerchantBusinessType;
  nextLabel: string;
  isContinueDisabled?: boolean;
  isSubmitting?: boolean;
  onChangeOwnerName?: (value: string) => void;
  onChangeBusinessName?: (value: string) => void;
  onChangeBusinessType: (value: MerchantBusinessType) => void;
  onChangeSubType: (subType: MerchantVerticalSubType) => void;
  onContinue: () => void;
}

/**
 * Per-service onboarding page shown one-by-one after VerticalSelectionStep.
 * Displays ONLY the business types, sub-types, and mandatory KYC for the active service.
 */
export function VerticalDetailStep({
  vertical,
  serviceIndex,
  totalServices,
  showAccountFields,
  ownerName,
  ownerPhotoSlot,
  businessName,
  businessType,
  nextLabel,
  isContinueDisabled = false,
  isSubmitting = false,
  onChangeOwnerName,
  onChangeBusinessName,
  onChangeBusinessType,
  onChangeSubType,
  onContinue,
}: VerticalDetailStepProps) {
  const def = VERTICAL_REGISTRY[vertical.verticalType];
  const allowedBusinessTypes = def.businessTypes;
  const effectiveBusinessType = allowedBusinessTypes.some((opt) => opt.value === businessType)
    ? businessType
    : allowedBusinessTypes[0].value;

  useEffect(() => {
    if (effectiveBusinessType !== businessType) {
      onChangeBusinessType(effectiveBusinessType);
    }
  }, [businessType, effectiveBusinessType, onChangeBusinessType]);

  const isDisabled =
    isSubmitting ||
    isContinueDisabled ||
    (showAccountFields && (!ownerName.trim() || !businessName.trim()));

  return (
    <View className="gap-4">
      <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
        <Card.Header className="flex-row items-center justify-between gap-2 p-0">
          <Card.Title className="text-base font-bold text-foreground">{def.label}</Card.Title>
          {totalServices > 1 ? (
            <Chip size="sm" variant="primary" color="accent">
              <Chip.Label>
                Service {serviceIndex + 1} of {totalServices}
              </Chip.Label>
            </Chip>
          ) : null}
        </Card.Header>
        <Card.Description className="text-xs text-muted">{def.description}</Card.Description>
      </Card>

      {showAccountFields ? (
        <View className="gap-3">
          <TextField isRequired isDisabled={isSubmitting}>
            <Label>Owner Name</Label>
            <Input
              value={ownerName}
              onChangeText={(val) => onChangeOwnerName?.(val)}
              placeholder="Owner full name"
            />
          </TextField>

          {ownerPhotoSlot}

          <TextField isRequired isDisabled={isSubmitting}>
            <Label>Business Name</Label>
            <Input
              value={businessName}
              onChangeText={(val) => onChangeBusinessName?.(val)}
              placeholder="Business name"
            />
          </TextField>
        </View>
      ) : null}

      <SelectField
        label={`${def.shortLabel} Business Type`}
        value={effectiveBusinessType}
        onChange={onChangeBusinessType}
        options={allowedBusinessTypes.map((opt) => ({
          label: opt.label,
          value: opt.value,
        }))}
      />

      {def.subTypes.length > 0 ? (
        <SelectField
          label={`${def.shortLabel} Category`}
          value={vertical.verticalSubType ?? def.subTypes[0].code}
          onChange={(nextSubType) => onChangeSubType(nextSubType as MerchantVerticalSubType)}
          options={def.subTypes.map((sub) => ({
            label: sub.label,
            value: sub.code,
          }))}
        />
      ) : null}

      <Button isDisabled={isDisabled} onPress={onContinue}>
        <Button.Label>{nextLabel}</Button.Label>
      </Button>
    </View>
  );
}

function inferDefaultBusinessTypeForVerticals(
  verticals: readonly MerchantVerticalSelection[],
): MerchantBusinessType {
  if (verticals.length === 1 && verticals[0].verticalType === MERCHANT_VERTICALS.FOOD) {
    return verticals[0].verticalSubType === 'home_kitchen'
      ? MERCHANT_BUSINESS_TYPES.HOME_KITCHEN
      : MERCHANT_BUSINESS_TYPES.RESTAURANT;
  }
  return MERCHANT_BUSINESS_TYPES.INDEPENDENT_STORE;
}

export interface BusinessFormProps {
  initialValues?: Partial<BusinessFormValues>;
  /**
   * When provided from the dedicated VerticalSelectionStep, BusinessForm hides the
   * vertical picker and renders only the sub-type options for these chosen verticals.
   */
  selectedVerticals?: MerchantVerticalSelection[];
  onSubmit: (values: BusinessFormValues) => void;
  isSubmitting?: boolean;
  enableVerticalSelection?: boolean;
}

export function BusinessForm({
  initialValues,
  selectedVerticals: externalVerticals,
  onSubmit,
  isSubmitting = false,
  enableVerticalSelection = false,
}: BusinessFormProps) {
  const hasExternalVerticals = Boolean(externalVerticals && externalVerticals.length > 0);
  const [ownerName, setOwnerName] = useState(initialValues?.ownerName ?? '');
  const [businessName, setBusinessName] = useState(initialValues?.businessName ?? '');
  const [businessType, setBusinessType] = useState<MerchantBusinessType>(
    initialValues?.businessType ??
      (hasExternalVerticals && externalVerticals
        ? inferDefaultBusinessTypeForVerticals(externalVerticals)
        : MERCHANT_BUSINESS_TYPES.RESTAURANT),
  );
  const [selectedVerticals, setSelectedVerticals] = useState<MerchantVerticalSelection[]>(() => {
    if (externalVerticals && externalVerticals.length > 0) {
      return externalVerticals;
    }
    if (initialValues?.verticals && initialValues.verticals.length > 0) {
      return initialValues.verticals;
    }
    return inferDefaultVerticalsForBusinessType(
      initialValues?.businessType ?? MERCHANT_BUSINESS_TYPES.RESTAURANT,
    ).map((entry) =>
      entry.verticalSubType
        ? { verticalType: entry.verticalType, verticalSubType: entry.verticalSubType }
        : { verticalType: entry.verticalType },
    );
  });

  useEffect(() => {
    if (externalVerticals && externalVerticals.length > 0) {
      setSelectedVerticals(externalVerticals);
      if (!initialValues?.businessType) {
        setBusinessType(inferDefaultBusinessTypeForVerticals(externalVerticals));
      }
    }
  }, [externalVerticals, initialValues?.businessType]);

  const showSubTypes = hasExternalVerticals || enableVerticalSelection;

  const requiredKycSummary = useMemo(() => {
    if (!showSubTypes) return '';
    return resolveRequiredKycDocuments(selectedVerticals)
      .filter((doc) => doc.required)
      .map((doc) => doc.label)
      .join(', ');
  }, [selectedVerticals, showSubTypes]);

  const handleSubTypeChange = (
    verticalType: MerchantVerticalSelection['verticalType'],
    verticalSubType: MerchantVerticalSubType,
  ) => {
    setSelectedVerticals((prev) =>
      prev.map((entry) =>
        entry.verticalType === verticalType ? { ...entry, verticalSubType } : entry,
      ),
    );
  };

  return (
    <View className="gap-3">
      {hasExternalVerticals ? (
        <View className="flex-row flex-wrap gap-2">
          {selectedVerticals.map((entry) => (
            <Chip key={entry.verticalType} size="sm" variant="primary" color="accent">
              <Chip.Label>{VERTICAL_REGISTRY[entry.verticalType].shortLabel}</Chip.Label>
            </Chip>
          ))}
        </View>
      ) : null}

      <TextField isRequired isDisabled={isSubmitting}>
        <Label>Owner Name</Label>
        <Input
          value={ownerName}
          onChangeText={setOwnerName}
          placeholder="Owner full name"
        />
      </TextField>

      <TextField isRequired isDisabled={isSubmitting}>
        <Label>Business Name</Label>
        <Input
          value={businessName}
          onChangeText={setBusinessName}
          placeholder="Business name"
        />
      </TextField>

      <SelectField
        label="Business Type"
        value={businessType}
        onChange={setBusinessType}
        options={[
          { label: 'Restaurant', value: MERCHANT_BUSINESS_TYPES.RESTAURANT },
          { label: 'Home Kitchen', value: MERCHANT_BUSINESS_TYPES.HOME_KITCHEN },
          { label: 'Independent Store', value: MERCHANT_BUSINESS_TYPES.INDEPENDENT_STORE },
          { label: 'Multi-Branch', value: MERCHANT_BUSINESS_TYPES.MULTI_BRANCH },
          { label: 'Brand', value: MERCHANT_BUSINESS_TYPES.BRAND },
          { label: 'Individual Seller', value: MERCHANT_BUSINESS_TYPES.INDIVIDUAL_SELLER },
        ]}
      />

      {!hasExternalVerticals && enableVerticalSelection ? (
        <Card className="gap-3 rounded-3xl border border-border bg-surface p-4">
          <Card.Header className="gap-1 p-0">
            <Card.Title className="text-sm font-bold text-foreground">Service Verticals</Card.Title>
            <Card.Description className="text-xs text-muted">
              Select one or more services your store offers. Each vertical requires verification
              before going live.
            </Card.Description>
          </Card.Header>
          <Card.Body className="gap-3 p-0">
            <View className="flex-row flex-wrap gap-2">
              {ALL_MERCHANT_VERTICALS.map((vertical) => {
                const isSelected = selectedVerticals.some(
                  (entry) => entry.verticalType === vertical,
                );
                return (
                  <Chip
                    key={vertical}
                    size="sm"
                    variant={isSelected ? 'primary' : 'secondary'}
                    color={isSelected ? 'accent' : 'default'}
                    onPress={() =>
                      setSelectedVerticals((prev) => toggleVerticalSelection(prev, vertical))
                    }
                  >
                    <Chip.Label>{VERTICAL_REGISTRY[vertical].shortLabel}</Chip.Label>
                  </Chip>
                );
              })}
            </View>
          </Card.Body>
        </Card>
      ) : null}

      {showSubTypes
        ? selectedVerticals.map((entry) => {
            const def = VERTICAL_REGISTRY[entry.verticalType];
            if (def.subTypes.length === 0) return null;
            return (
              <SelectField
                key={entry.verticalType}
                label={`${def.shortLabel} Type`}
                value={entry.verticalSubType ?? def.subTypes[0].code}
                onChange={(nextSubType) =>
                  handleSubTypeChange(entry.verticalType, nextSubType as MerchantVerticalSubType)
                }
                options={def.subTypes.map((sub) => ({
                  label: sub.label,
                  value: sub.code,
                }))}
              />
            );
          })
        : null}

      {requiredKycSummary ? (
        <Alert status="accent" className="rounded-2xl">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description className="text-xs">
              Mandatory KYC required before going live: {requiredKycSummary}
            </Alert.Description>
          </Alert.Content>
        </Alert>
      ) : null}

      <Button
        isDisabled={isSubmitting || !ownerName.trim() || !businessName.trim()}
        onPress={() =>
          onSubmit(
            showSubTypes
              ? { ownerName, businessName, businessType, verticals: selectedVerticals }
              : { ownerName, businessName, businessType },
          )
        }
      >
        <Button.Label>Save Business</Button.Label>
      </Button>
    </View>
  );
}
