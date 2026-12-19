import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, Card } from 'heroui-native';
import { AuthScreenLayout, mobileAppName } from '@org/ui-mobile';
import { useSession } from '../../store/session';

export default function SessionExpiredScreen() {
  const router = useRouter();
  const { clearSessionExpired } = useSession();

  const handleSignInAgain = () => {
    clearSessionExpired();
    router.replace('/(auth)/login');
  };

  return (
    <AuthScreenLayout
      brandName={mobileAppName}
      tagline={['Food, Groceries,', 'Home Chefs & Rides']}
    >
      <Card className="rounded-3xl border border-border bg-surface p-6 shadow-none">
        <View className="gap-4">
          <View className="gap-1.5">
            <Text className="text-xl font-bold text-foreground">Session Expired</Text>
            <Text className="text-sm leading-5 text-muted">
              Your session has expired. Please sign in again to continue using {mobileAppName}.
            </Text>
          </View>

          <Button className="min-h-12 rounded-2xl" onPress={handleSignInAgain}>
            <Button.Label>Sign In Again</Button.Label>
          </Button>
        </View>
      </Card>
    </AuthScreenLayout>
  );
}
