import {
  useCallback,
  useEffect,
  useState } from 'react';
import {
  ScrollView,
} from 'react-native';
import { router } from 'expo-router';
import {
  AppEmptyState,
  PromoBannerCard,
  ScreenErrorState,
  ServiceCategoryGrid,
  ServiceGridSkeleton,
  type ServiceCategoryItem,
  useToast,
  AppRefreshControl,
} from '@org/ui-mobile';
import { getApiErrorMessage } from '../../../config/api';
import { useBannersByPlacement, useCatalogStore } from '../../../store/catalog.store';

export default function AllServicesScreen() {
  const { showToast } = useToast();
  const services = useCatalogStore((s) => s.services);
  const banners = useBannersByPlacement('all_services_promo');
  const servicesLoading = useCatalogStore((s) => s.servicesLoading);
  const servicesError = useCatalogStore((s) => s.servicesError);
  const fetchServices = useCatalogStore((s) => s.fetchServices);
  const fetchBanners = useCatalogStore((s) => s.fetchBanners);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(
    async (force = false) => {
      try {
        await Promise.all([
          fetchServices({ force }),
          fetchBanners('all_services_promo', { force }),
        ]);
      } catch (err) {
        if (force) {
          showToast({
            title: 'Could not refresh services',
            description: getApiErrorMessage(err),
            tone: 'danger',
          });
        }
      } finally {
        setRefreshing(false);
      }
    },
    [fetchBanners, fetchServices, showToast],
  );

  useEffect(() => {
    void loadData(false);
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
      else if (svc.serviceType === 'parcel' || svc.serviceType === 'documents') {
        router.push('/parcel');
      } else {
        router.push(`/stores?service=${encodeURIComponent(svc.serviceType)}` as never);
      }
    },
  }));

  const showInitialSkeleton = servicesLoading && services.length === 0;

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void loadData(true);
          }}
        />
      }
    >
      {showInitialSkeleton ? (
        <ServiceGridSkeleton count={8} framed={false} />
      ) : servicesError && services.length === 0 ? (
        <ScreenErrorState
          title="Unable to load services"
          message={servicesError}
          retryLabel="Retry"
          onRetry={() => void loadData(true)}
        />
      ) : gridItems.length === 0 ? (
        <AppEmptyState title="No services available" description="Check back soon." />
      ) : (
        <ServiceCategoryGrid items={gridItems} framed={false} />
      )}

      {banners.map((banner) => (
        <PromoBannerCard
          key={banner.id}
          title={banner.title}
          subtitle={banner.subtitle}
          imageUrl={banner.imageUrl}
          onPress={banner.deepLink ? () => router.push(banner.deepLink as never) : undefined}
        />
      ))}
    </ScrollView>
  );
}
