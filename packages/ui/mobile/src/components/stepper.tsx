import { Separator, Surface } from 'heroui-native';
import { Text, View } from 'react-native';
import type { StepperProps } from '@org/app-core';

/**
 * Multi-step horizontal onboarding progress indicator built with HeroUI Native primitives.
 * Renders circular numbered step nodes connected by HeroUI Separator lines,
 * with labels centered beneath each node.
 */
export function Stepper({ steps, currentStep }: StepperProps) {
  return (
    <View className="w-full py-2">
      <View className="flex-row items-start">
        {steps.map((step, index) => {
          const isCompleted = index < currentStep;
          const isCurrent = index === currentStep;
          const isFirst = index === 0;
          const isLast = index === steps.length - 1;

          const circleClass = isCurrent
            ? 'border-accent bg-accent'
            : isCompleted
              ? 'border-success bg-success'
              : 'border-border bg-surface';

          const numberClass = isCurrent
            ? 'font-bold text-accent-foreground'
            : isCompleted
              ? 'font-bold text-success-foreground'
              : 'font-medium text-muted';

          const leftLineClass = isFirst
            ? 'bg-transparent'
            : index <= currentStep
              ? 'bg-success'
              : 'bg-border';

          const rightLineClass = isLast
            ? 'bg-transparent'
            : index < currentStep
              ? 'bg-success'
              : 'bg-border';

          const stateLabel = isCurrent ? 'current' : isCompleted ? 'completed' : 'upcoming';

          return (
            <View
              key={step.id}
              className="flex-1 items-center"
              accessible
              accessibilityLabel={`Step ${index + 1} of ${steps.length}: ${step.label}, ${stateLabel}`}
            >
              <View className="w-full flex-row items-center">
                <Separator thickness={1.5} className={`flex-1 ${leftLineClass}`} />
                <Surface
                  variant="default"
                  className={`h-9 w-9 items-center justify-center rounded-full border p-0 ${circleClass}`}
                >
                  <Text className={`text-sm ${numberClass}`}>
                    {isCompleted ? '✓' : index + 1}
                  </Text>
                </Surface>
                <Separator thickness={1.5} className={`flex-1 ${rightLineClass}`} />
              </View>
              <Text
                numberOfLines={1}
                className={`mt-1.5 px-1 text-center text-xs ${
                  isCurrent
                    ? 'font-semibold text-foreground'
                    : isCompleted
                      ? 'font-medium text-foreground'
                      : 'font-medium text-muted'
                }`}
              >
                {step.label}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}
