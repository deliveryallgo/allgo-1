import { Button, Input, Label, TextField } from 'heroui-native';
import { useState } from 'react';
import { View } from 'react-native';
import { SelectField } from '../primitives/select-field';

export interface VehicleFormValues {
  vehicleType: 'bicycle' | 'scooter' | 'motorcycle' | 'car' | 'van';
  make: string;
  model: string;
  registrationNumber: string;
}

export interface VehicleFormProps {
  initialValues?: Partial<VehicleFormValues>;
  onSubmit: (values: VehicleFormValues) => void;
  isSubmitting?: boolean;
}

export function VehicleForm({ initialValues, onSubmit, isSubmitting = false }: VehicleFormProps) {
  const [vehicleType, setVehicleType] = useState<VehicleFormValues['vehicleType']>(
    initialValues?.vehicleType ?? 'motorcycle',
  );
  const [make, setMake] = useState(initialValues?.make ?? '');
  const [model, setModel] = useState(initialValues?.model ?? '');
  const [registrationNumber, setRegistrationNumber] = useState(
    initialValues?.registrationNumber ?? '',
  );

  return (
    <View className="gap-3">
      <SelectField
        label="Vehicle Type"
        value={vehicleType}
        onChange={setVehicleType}
        options={[
          { label: 'Bicycle', value: 'bicycle' },
          { label: 'Scooter', value: 'scooter' },
          { label: 'Motorcycle', value: 'motorcycle' },
          { label: 'Car', value: 'car' },
          { label: 'Van', value: 'van' },
        ]}
      />
      <TextField isRequired isDisabled={isSubmitting}>
        <Label>Make</Label>
        <Input value={make} onChangeText={setMake} placeholder="Honda" />
      </TextField>
      <TextField isRequired isDisabled={isSubmitting}>
        <Label>Model</Label>
        <Input value={model} onChangeText={setModel} placeholder="Activa 6G" />
      </TextField>
      <TextField isRequired isDisabled={isSubmitting}>
        <Label>Registration Number</Label>
        <Input
          value={registrationNumber}
          onChangeText={setRegistrationNumber}
          placeholder="KA01AB1234"
          autoCapitalize="characters"
        />
      </TextField>
      <Button
        isDisabled={isSubmitting || !make.trim() || !model.trim() || !registrationNumber.trim()}
        onPress={() => onSubmit({ vehicleType, make, model, registrationNumber })}
      >
        <Button.Label>Save Vehicle</Button.Label>
      </Button>
    </View>
  );
}
