import { useThemeColor } from 'heroui-native';
import { Text, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

export interface BarChartDatum {
  label: string;
  value: number;
}

export interface SimpleBarChartProps {
  data: BarChartDatum[];
  height?: number;
}

export function SimpleBarChart({ data, height = 140 }: SimpleBarChartProps) {
  const [accent, muted] = useThemeColor(['accent', 'muted']);
  const max = Math.max(1, ...data.map((d) => d.value));

  return (
    <View className="gap-3 rounded-3xl border border-border bg-surface p-4 shadow-none">
      <View className="flex-row items-end justify-between gap-2" style={{ height }}>
        {data.map((item) => {
          const isPeak = item.value === max && max > 0;
          const barHeight = Math.max(8, Math.round((item.value / max) * (height - 28)));
          return (
            <View key={item.label} className="flex-1 items-center justify-end gap-1.5">
              <Svg width={24} height={barHeight}>
                <Rect
                  x={0}
                  y={0}
                  width={24}
                  height={barHeight}
                  rx={8}
                  fill={isPeak ? accent : muted}
                />
              </Svg>
              <Text className="text-[11px] font-semibold text-muted" numberOfLines={1}>
                {item.label}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}
