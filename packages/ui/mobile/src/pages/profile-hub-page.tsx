import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react-native';
import {
  Analytics01Icon,
  ArrowRight01Icon,
  Award01Icon,
  Car01Icon,
  CheckmarkBadge01Icon,
  CleanIcon,
  DocumentValidationIcon,
  File01Icon,
  HelpCircleIcon,
  InformationCircleIcon,
  Location01Icon,
  Notification01Icon,
  Package01Icon,
  Settings01Icon,
  Shield01Icon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
  UserEdit01Icon,
  Wallet01Icon,
} from '@hugeicons/core-free-icons';
import { Avatar } from '../components/primitives/avatar';
import type { ListRowProps } from '../components/primitives/list-row';
import { SettingsList } from '../components/account/settings-list';
import { SignOutButton } from '../components/account/sign-out-button';

export interface ProfileHubSection {
  title?: string;
  items: ListRowProps[];
}

export interface ProfileHubPageProps {
  name: string;
  phone?: string | null;
  avatarUri?: string | null;
  isVerified?: boolean;
  onEditProfile?: () => void;
  sections: ProfileHubSection[];
  onSignOut: () => void | Promise<void>;
  signOutLabel?: string;
  versionLabel: string;
  extraContent?: ReactNode;
}

const PROFILE_MENU_ICONS = {
  about: InformationCircleIcon,
  addresses: Location01Icon,
  analytics: Analytics01Icon,
  cart: ShoppingCart01Icon,
  edit: UserEdit01Icon,
  inventory: Package01Icon,
  kyc: DocumentValidationIcon,
  laundry: CleanIcon,
  notifications: Notification01Icon,
  orders: ShoppingBag01Icon,
  performance: Award01Icon,
  privacy: Shield01Icon,
  rides: Car01Icon,
  settings: Settings01Icon,
  support: HelpCircleIcon,
  terms: File01Icon,
  wallet: Wallet01Icon,
} satisfies Record<string, IconSvgElement>;

export type ProfileMenuIconName = keyof typeof PROFILE_MENU_ICONS;

export function ProfileMenuIcon({ name, size = 20 }: { name: ProfileMenuIconName; size?: number }) {
  const [mutedColor] = useThemeColor(['muted']);
  return <HugeiconsIcon icon={PROFILE_MENU_ICONS[name]} size={size} color={mutedColor} />;
}

export function ProfileMenuChevron() {
  const [mutedColor] = useThemeColor(['muted']);
  return <HugeiconsIcon icon={ArrowRight01Icon} size={18} color={mutedColor} strokeWidth={1.75} />;
}

export function ProfileHubPage({
  name,
  phone,
  avatarUri = null,
  isVerified = false,
  onEditProfile,
  sections,
  onSignOut,
  signOutLabel = 'Sign Out',
  versionLabel,
  extraContent,
}: ProfileHubPageProps) {
  const insets = useSafeAreaInsets();
  const [mutedColor, successColor] = useThemeColor(['muted', 'success']);

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-6 px-4"
      contentContainerStyle={{
        paddingTop: Math.max(16, insets.top + 8),
        paddingBottom: Math.max(96, insets.bottom + 96),
      }}
    >
      <View className="flex-row items-center gap-3.5 rounded-3xl border border-border bg-surface p-4">
        <View className="rounded-full border border-border p-0.5">
          <Avatar name={name} uri={avatarUri} size="lg" />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-1.5">
            <Text className="shrink text-base font-bold text-foreground" numberOfLines={1}>
              {name}
            </Text>
            {isVerified ? (
              <HugeiconsIcon
                icon={CheckmarkBadge01Icon}
                size={16}
                color={successColor}
                strokeWidth={2}
                accessibilityLabel="Verified"
              />
            ) : null}
          </View>
          {phone ? <Text className="text-xs text-muted">{phone}</Text> : null}
          {!isVerified ? (
            <Text className="text-xs font-medium text-warning">Pending verification</Text>
          ) : null}
        </View>
        {onEditProfile ? (
          <Button
            variant="secondary"
            size="sm"
            isIconOnly
            onPress={onEditProfile}
            accessibilityLabel="Edit Profile"
          >
            <HugeiconsIcon icon={UserEdit01Icon} size={18} color={mutedColor} />
          </Button>
        ) : null}
      </View>

      {extraContent}

      {sections.map((section, idx) => (
        <SettingsList
          key={section.title ?? `section-${idx}`}
          title={section.title}
          items={section.items}
        />
      ))}

      <View className="gap-3 pt-1">
        <SignOutButton onSignOut={onSignOut} label={signOutLabel} />
        <Text className="text-center text-xs text-muted">{versionLabel}</Text>
      </View>
    </ScrollView>
  );
}
