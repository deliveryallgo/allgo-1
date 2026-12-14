import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Button, Card, Input, Switch } from 'heroui-native';
import { AppEmptyState, BrandHeader, MoneyText, useToast } from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';

interface ProductVariant {
  id: string;
  name: string;
  priceDelta?: string | number | null;
  price?: string | number | null;
}

interface ProductImage {
  id?: string;
  url: string;
  altText?: string | null;
}

interface ProductDetail {
  id: string;
  name: string;
  description?: string | null;
  basePrice?: string | number | null;
  pricePaise?: number | null;
  isAvailable?: boolean;
  images?: ProductImage[];
  variants?: ProductVariant[];
}

function isValidHttpsUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export default function MerchantProductDetailScreen() {
  const { productId } = useLocalSearchParams<{ productId: string }>();
  const router = useRouter();
  const { showToast } = useToast();

  const [item, setItem] = useState<ProductDetail | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [isAvailable, setIsAvailable] = useState(true);
  const [variantName, setVariantName] = useState('');
  const [variantPriceDelta, setVariantPriceDelta] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [addingVariant, setAddingVariant] = useState(false);
  const [imageUrl, setImageUrl] = useState('');
  const [imageAltText, setImageAltText] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  const loadProduct = useCallback(async () => {
    if (!productId) return;
    setError(null);
    try {
      const data = await mobileMerchantApi.request<ProductDetail>(`/catalog/items/${productId}`);
      setItem(data);
      setName(data.name ?? '');
      setDescription(data.description ?? '');
      const resolvedPrice =
        data.basePrice !== undefined && data.basePrice !== null
          ? String(data.basePrice)
          : ((data.pricePaise ?? 0) / 100).toFixed(2);
      setPrice(resolvedPrice);
      setIsAvailable(data.isAvailable ?? true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load product');
    }
  }, [productId]);

  useEffect(() => {
    setLoading(true);
    void loadProduct().finally(() => setLoading(false));
  }, [loadProduct]);

  const handleSave = async () => {
    if (!productId || !name.trim()) return;
    setSaving(true);
    try {
      const parsedPrice = Number.parseFloat(price);
      const updated = await mobileMerchantApi.request<ProductDetail>(
        `/catalog/items/${productId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            name: name.trim(),
            description: description.trim() || undefined,
            basePrice: Number.isFinite(parsedPrice) ? parsedPrice : undefined,
            isAvailable,
          }),
        },
      );
      setItem((prev) => ({ ...(prev ?? updated), ...updated }));
      showToast({ title: 'Product updated', tone: 'success' });
    } catch (err) {
      showToast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Unable to save product',
        tone: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = () => {
    if (!productId) return;
    Alert.alert('Delete Product', `Are you sure you want to delete "${item?.name ?? 'this item'}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              await mobileMerchantApi.request(`/catalog/items/${productId}`, {
                method: 'DELETE',
              });
              showToast({ title: 'Product deleted', tone: 'info' });
              router.back();
            } catch (err) {
              showToast({
                title: 'Delete failed',
                description: err instanceof Error ? err.message : 'Unable to delete product',
                tone: 'danger',
              });
            }
          })();
        },
      },
    ]);
  };

  const handleAddVariant = async () => {
    if (!productId || !variantName.trim()) return;
    setAddingVariant(true);
    try {
      const delta = Number.parseFloat(variantPriceDelta) || 0;
      const created = await mobileMerchantApi.request<ProductVariant>(
        `/catalog/items/${productId}/variants`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: variantName.trim(),
            priceDelta: delta,
          }),
        },
      );
      setItem((prev) =>
        prev ? { ...prev, variants: [...(prev.variants ?? []), created] } : prev,
      );
      setVariantName('');
      setVariantPriceDelta('');
      showToast({ title: 'Variant added', tone: 'success' });
    } catch (err) {
      showToast({
        title: 'Failed to add variant',
        description: err instanceof Error ? err.message : 'Unable to add variant',
        tone: 'danger',
      });
    } finally {
      setAddingVariant(false);
    }
  };

  // Native gallery picking requires `expo-image-picker`, which is not installed in this app.
  const handleAddImage = async () => {
    if (!productId) return;
    const trimmedUrl = imageUrl.trim();
    if (!isValidHttpsUrl(trimmedUrl)) {
      setImageError('Please enter a valid https:// image URL.');
      return;
    }
    setImageError(null);
    setUploadingImage(true);
    try {
      const created = await mobileMerchantApi.request<ProductImage>(
        `/catalog/items/${productId}/images`,
        {
          method: 'POST',
          body: JSON.stringify({
            url: trimmedUrl,
            altText: imageAltText.trim() || item?.name || undefined,
          }),
        },
      );
      setItem((prev) =>
        prev ? { ...prev, images: [...(prev.images ?? []), created] } : prev,
      );
      setImageUrl('');
      setImageAltText('');
      await loadProduct();
      showToast({ title: 'Product image added', tone: 'success' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to add image';
      setImageError(message);
      showToast({
        title: 'Image upload failed',
        description: message,
        tone: 'danger',
      });
    } finally {
      setUploadingImage(false);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (error || !item) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Could not load product"
          description={error ?? 'Product not found.'}
          action={
            <Button
              size="sm"
              className="rounded-full"
              onPress={() => {
                setLoading(true);
                void loadProduct().finally(() => setLoading(false));
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      </View>
    );
  }

  const variants = item.variants ?? [];

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4 pb-10">
      <BrandHeader roleLabel="Merchant Partner" subtitle="PRODUCT DETAILS" />

      <Card className="rounded-3xl border border-border bg-surface p-4">
        <View className="gap-3">
          <Text className="text-base font-bold text-foreground">Edit Product</Text>
          <Input value={name} onChangeText={setName} placeholder="Product name" />
          <Input value={description} onChangeText={setDescription} placeholder="Description" />
          <Input
            value={price}
            onChangeText={setPrice}
            keyboardType="numeric"
            placeholder="Price (INR)"
          />
          <View className="flex-row items-center justify-between py-1">
            <Text className="text-sm font-medium text-foreground">Available for order</Text>
            <Switch
              isSelected={isAvailable}
              onSelectedChange={setIsAvailable}
              accessibilityLabel="Toggle product availability"
            />
          </View>
          <View className="flex-row gap-2">
            <Button
              className="flex-1 rounded-full"
              isDisabled={saving || !name.trim()}
              onPress={handleSave}
            >
              <Button.Label>{saving ? 'Saving...' : 'Save Changes'}</Button.Label>
            </Button>
            <Button variant="danger-soft" className="rounded-full" onPress={handleDelete}>
              <Button.Label>Delete</Button.Label>
            </Button>
          </View>
        </View>
      </Card>

      <Card className="rounded-3xl border border-border bg-surface p-4">
        <View className="gap-3">
          <Text className="text-base font-bold text-foreground">Product Images</Text>
          {(item.images ?? []).length > 0 ? (
            <View className="flex-row flex-wrap gap-2">
              {(item.images ?? []).map((img, idx) => (
                <Image
                  key={img.id ?? `${img.url}-${idx}`}
                  source={{ uri: img.url }}
                  accessibilityLabel={img.altText ?? item.name}
                  className="h-20 w-20 rounded-2xl border border-border bg-background"
                  resizeMode="cover"
                />
              ))}
            </View>
          ) : (
            <Text className="text-xs text-muted">No product images yet.</Text>
          )}
          <Input
            value={imageUrl}
            onChangeText={(text) => {
              setImageUrl(text);
              if (imageError) setImageError(null);
            }}
            placeholder="https://example.com/product.jpg"
            autoCapitalize="none"
            keyboardType="url"
          />
          <Input
            value={imageAltText}
            onChangeText={setImageAltText}
            placeholder="Alt text (optional)"
          />
          {isValidHttpsUrl(imageUrl) ? (
            <Image
              source={{ uri: imageUrl.trim() }}
              accessibilityLabel={imageAltText.trim() || 'New product image preview'}
              className="h-36 w-full rounded-2xl border border-border bg-background"
              resizeMode="cover"
            />
          ) : null}
          {imageError ? (
            <View className="flex-row items-center justify-between gap-2 rounded-2xl border border-danger/40 bg-danger/10 px-3 py-2">
              <Text className="flex-1 text-xs text-danger">{imageError}</Text>
              <Button size="sm" variant="secondary" onPress={handleAddImage} isDisabled={uploadingImage}>
                <Button.Label>Retry</Button.Label>
              </Button>
            </View>
          ) : null}
          <Button
            size="sm"
            className="rounded-full"
            isDisabled={uploadingImage || !imageUrl.trim()}
            onPress={handleAddImage}
          >
            <Button.Label>{uploadingImage ? 'Adding...' : 'Add Image'}</Button.Label>
          </Button>
        </View>
      </Card>

      <Card className="rounded-3xl border border-border bg-surface p-4">
        <View className="gap-3">
          <Text className="text-base font-bold text-foreground">Variants</Text>
          {variants.length === 0 ? (
            <Text className="text-xs text-muted">No variants yet.</Text>
          ) : (
            variants.map((v) => (
              <View
                key={v.id}
                className="flex-row items-center justify-between rounded-2xl border border-border bg-background px-3 py-2.5"
              >
                <Text className="text-sm font-semibold text-foreground">{v.name}</Text>
                <MoneyText
                  amount={v.priceDelta ?? v.price ?? 0}
                  className="text-xs font-bold text-accent"
                />
              </View>
            ))
          )}

          <View className="mt-1 gap-2">
            <Text className="text-xs font-semibold text-muted">Add Variant</Text>
            <View className="flex-row gap-2">
              <Input
                value={variantName}
                onChangeText={setVariantName}
                placeholder="Variant name (e.g. Large)"
                className="flex-1"
              />
              <Input
                value={variantPriceDelta}
                onChangeText={setVariantPriceDelta}
                keyboardType="numeric"
                placeholder="+₹"
                className="w-24"
              />
            </View>
            <Button
              size="sm"
              className="rounded-full"
              isDisabled={addingVariant || !variantName.trim()}
              onPress={handleAddVariant}
            >
              <Button.Label>{addingVariant ? 'Adding...' : 'Add Variant'}</Button.Label>
            </Button>
          </View>
        </View>
      </Card>
    </ScrollView>
  );
}
