import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { AppEmptyState, SkeletonCard } from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';

interface ContentPage {
  title: string;
  bodyMarkdown: string;
}

export default function MerchantContentScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const [page, setPage] = useState<ContentPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!slug) return;
    const loadPage = async () => {
      setLoading(true);
      try {
        const result = await mobileMerchantApi.request<ContentPage>(
          `/content/${encodeURIComponent(slug)}`,
        );
        if (active) setPage(result);
      } catch (err: unknown) {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load page');
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadPage();
    return () => {
      active = false;
    };
  }, [slug]);

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
      {loading ? (
        <SkeletonCard />
      ) : error ? (
        <AppEmptyState title="Unable to load page" description={error} />
      ) : page ? (
        <View className="gap-3 rounded-3xl border border-border bg-surface p-4">
          <Text className="text-xl font-bold text-foreground">{page.title}</Text>
          <Text className="text-sm leading-6 text-foreground">{page.bodyMarkdown}</Text>
        </View>
      ) : null}
    </ScrollView>
  );
}
