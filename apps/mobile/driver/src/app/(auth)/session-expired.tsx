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
      brandName={`${mobileAppName} Mobility Partner`}
      tagline={['Session expired.', 'Please sign in again.']}
    >
      <Card>
        <Card.Body className="gap-4">
          <Text className="text-sm text-muted">
            Sign in with your mobile number to resume deliveries or rides.
          </Text>
          <View>
            <Button className="w-full rounded-full" onPress={handleSignInAgain}>
              <Button.Label>Sign In Again</Button.Label>
            </Button>
          </View>
        </Card.Body>
      </Card>
    </AuthScreenLayout>
  );
}
