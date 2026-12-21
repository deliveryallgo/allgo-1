import type { ReactNode } from 'react';
import { Button } from 'heroui-native';
import { Text, View } from 'react-native';
import type { StepperStep } from '@org/app-core';
import { Stepper } from '../stepper';

export interface WizardShellProps {
  title: string;
  subtitle?: string;
  steps: StepperStep[];
  currentStep: number;
  onBack?: () => void;
  onNext?: () => void;
  nextLabel?: string;
  isNextDisabled?: boolean;
  isSubmitting?: boolean;
  children: ReactNode;
}

export function WizardShell({
  title,
  subtitle,
  steps,
  currentStep,
  onBack,
  onNext,
  nextLabel = 'Continue',
  isNextDisabled = false,
  isSubmitting = false,
  children,
}: WizardShellProps) {
  return (
    <View className="flex-1 gap-4">
      <View className="gap-1">
        <Text className="text-xl font-bold text-foreground">{title}</Text>
        {subtitle ? <Text className="text-sm text-muted">{subtitle}</Text> : null}
      </View>
      <Stepper steps={steps} currentStep={currentStep} />
      <View className="flex-1">{children}</View>
      <View className="flex-row gap-3 pt-2">
        {onBack && currentStep > 0 ? (
          <Button variant="tertiary" isDisabled={isSubmitting} onPress={onBack}>
            <Button.Label>Back</Button.Label>
          </Button>
        ) : null}
        {onNext ? (
          <Button isDisabled={isSubmitting || isNextDisabled} onPress={onNext} className="flex-1">
            <Button.Label>{nextLabel}</Button.Label>
          </Button>
        ) : null}
      </View>
    </View>
  );
}
