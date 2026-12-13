import { SearchField } from 'heroui-native';

export interface SearchBarProps {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
}

export function SearchBar({ value, onChangeText, placeholder = 'Search...' }: SearchBarProps) {
  return (
    <SearchField value={value} onChange={onChangeText} className="w-full">
      <SearchField.Group className="min-h-12 rounded-xl border border-border bg-surface px-3">
        <SearchField.SearchIcon />
        <SearchField.Input
          placeholder={placeholder}
          accessibilityLabel={placeholder}
          className="text-sm font-medium text-foreground"
        />
        <SearchField.ClearButton accessibilityLabel="Clear search" />
      </SearchField.Group>
    </SearchField>
  );
}
