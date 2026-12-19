import { Input } from 'heroui-native';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button } from 'heroui-native/button';
import { OtpInput } from '../primitives/otp-input';

export interface ProofOfDeliveryValues {
  recipientName: string;
  otpCode: string;
  notes: string;
  photoUri?: string | null;
}

export interface ProofOfDeliveryFormProps {
  /** 'delivery' (default) or 'pickup' handover; only labels/copy differ. */
  mode?: 'pickup' | 'delivery';
  onPickPhoto?: () => Promise<string | null>;
  onSubmit: (values: ProofOfDeliveryValues) => void;
  isSubmitting?: boolean;
}

export function ProofOfDeliveryForm({
  mode = 'delivery',
  onPickPhoto,
  onSubmit,
  isSubmitting = false,
}: ProofOfDeliveryFormProps) {
  const [recipientName, setRecipientName] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [notes, setNotes] = useState('');
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const noun = mode === 'pickup' ? 'Pickup' : 'Delivery';

  return (
    <View className="gap-3 rounded-3xl border border-border bg-surface p-4 shadow-none">
      <Text className="text-sm font-semibold text-foreground">{`Proof of ${noun}`}</Text>
      <Input
        value={recipientName}
        onChangeText={setRecipientName}
        placeholder="Recipient name"
        className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm text-foreground"
      />
      <OtpInput value={otpCode} onChangeText={setOtpCode} length={4} />
      <Input
        value={notes}
        onChangeText={setNotes}
        placeholder={`${noun} notes (optional)`}
        className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm text-foreground"
      />
      {onPickPhoto ? (
        <Button
          size="sm"
          variant="secondary"
          onPress={async () => {
            const uri = await onPickPhoto();
            if (uri) setPhotoUri(uri);
          }}
        >
          {photoUri ? 'Photo Attached' : `Capture ${noun} Photo`}
        </Button>
      ) : null}
      <Button
        isDisabled={isSubmitting || !recipientName.trim()}
        onPress={() => onSubmit({ recipientName, otpCode, notes, photoUri })}
      >
        {`Complete ${noun}`}
      </Button>
    </View>
  );
}
