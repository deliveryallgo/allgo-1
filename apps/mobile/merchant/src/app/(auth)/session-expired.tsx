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
    router.replace('/(auth)/login' as never);
  };

  return (
    <AuthScreenLayout
      brandName={`${mobileAppName} Merchant Studio`}
      title="Session expired"
      subtitle="Your session has expired or was signed out. Please sign in again to continue."
    >
      <Card>
        <Card.Body className="gap-4">
          <View className="gap-1">
            <Text className="text-sm font-medium text-foreground">
              Authentication required
            </Text>
            <Text className="text-sm text-muted">
              For your security, you need to sign in again before accessing your merchant studio.
            </Text>
          </View>
          <Button className="rounded-full" onPress={handleSignInAgain}>
            <Button.Label>Sign In Again</Button.Label>
          </Button>
        </Card.Body>
      </Card>
    </AuthScreenLayout>
  );
}
