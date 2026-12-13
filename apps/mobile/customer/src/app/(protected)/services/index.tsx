import { useCallback, useEffect, useState } from 'react';
import { Image, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button, PressableFeedback } from 'heroui-native';
import {
  AppEmptyState,
  ServiceCategoryGrid,
  SkeletonCard,
  type ServiceCategoryItem,
  useToast,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';

interface ApiServiceCategory {
  id: string;
  slug: string;
  name: string;
  iconUrl?: string | null;
  serviceType: string;
  status: 'active' | 'coming_soon' | 'disabled';
}

interface ApiBanner {
  id: string;
  title: string;
  subtitle?: string | null;
  imageUrl: string;
  deepLink?: string | null;
}

export default function AllServicesScreen() {
  const { showToast } = useToast();
  const [services, setServices] = useState<ApiServiceCategory[]>([]);
  const [banners, setBanners] = useState<ApiBanner[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [servicesRes, bannersRes] = await Promise.all([
        mobileCustomerApi.request<{ items: ApiServiceCategory[] }>('/services'),
        mobileCustomerApi.request<{ items: ApiBanner[] }>('/banners?placement=all_services_promo'),
      ]);
      setServices(servicesRes.items ?? []);
      setBanners(bannersRes.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load services');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const gridItems: ServiceCategoryItem[] = services.map((svc) => ({
    id: svc.id,
    slug: svc.slug,
    name: svc.name,
    iconUrl: svc.iconUrl,
    serviceType: svc.serviceType,
    status: svc.status,
    onPress: () => {
      if (svc.status === 'coming_soon') {
        showToast({ title: svc.name, description: 'Coming soon to your area.' });
        return;
      }
      if (svc.serviceType === 'mobility') router.push('/rides');
      else if (svc.serviceType === 'parcel' || svc.serviceType === 'documents')
        router.push('/parcel');
      else router.push(`/stores?service=${encodeURIComponent(svc.serviceType)}` as never);
    },
  }));

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void loadData();
          }}
        />
      }
    >
      <Text className="text-xl font-bold text-foreground">All Services</Text>

      {loading ? (
        <View className="gap-3">
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : error ? (
        <View className="items-center gap-3 rounded-3xl border border-border bg-surface p-6">
          <Text className="text-center text-sm text-danger">{error}</Text>
          <Button size="sm" onPress={() => void loadData()}>
            Retry
          </Button>
        </View>
      ) : gridItems.length === 0 ? (
        <AppEmptyState title="No services available" description="Check back soon." />
      ) : (
        <ServiceCategoryGrid items={gridItems} />
      )}

      {banners.map((banner) => (
        <PressableFeedback
          key={banner.id}
          onPress={() => {
            if (banner.deepLink) router.push(banner.deepLink as never);
          }}
          className="overflow-hidden rounded-3xl border border-border bg-surface"
        >
          <Image source={{ uri: banner.imageUrl }} className="h-36 w-full" resizeMode="cover" />
          <View className="p-3">
            <Text className="text-sm font-bold text-foreground">{banner.title}</Text>
            {banner.subtitle ? <Text className="text-xs text-muted">{banner.subtitle}</Text> : null}
          </View>
        </PressableFeedback>
      ))}
    </ScrollView>
  );
}
