import {
  useCallback,
  useEffect,
  useState } from 'react';
import {
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Button, Input } from 'heroui-native';
import { AppEmptyState, AppKeyboardScrollView, SkeletonCard, AppRefreshControl,
} from '@org/ui-mobile';
import { mobileDriverApi } from '../../../../lib/auth';

interface TicketMessage {
  id: string;
  senderRole: string;
  body: string;
  createdAt: string;
}

interface TicketDetail {
  subject: string;
  status: string;
  messages: TicketMessage[];
}

export default function DriverSupportTicketScreen() {
  const { ticketId } = useLocalSearchParams<{ ticketId: string }>();
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!ticketId) return;
    setError(null);
    try {
      setTicket(await mobileDriverApi.request<TicketDetail>(`/support/tickets/${ticketId}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load support conversation');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [ticketId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <AppKeyboardScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void load();
          }}
        />
      }
    >
      {loading ? (
        <SkeletonCard />
      ) : error ? (
        <AppEmptyState
          title="Unable to load conversation"
          description={error}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void load();
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : ticket ? (
        <>
          <View className="gap-1">
            <Text className="text-xl font-bold text-foreground">{ticket.subject}</Text>
            <Text className="text-sm capitalize text-muted">
              {ticket.status.replaceAll('_', ' ')}
            </Text>
          </View>
          {ticket.messages.map((entry) => (
            <View
              key={entry.id}
              className={`max-w-[90%] gap-1 rounded-2xl p-4 ${
                entry.senderRole === 'driver' || entry.senderRole === 'customer'
                  ? 'self-end bg-accent/10'
                  : 'self-start border border-border bg-surface'
              }`}
            >
              <Text className="text-xs font-semibold capitalize text-muted">
                {entry.senderRole}
              </Text>
              <Text className="text-sm leading-5 text-foreground">{entry.body}</Text>
              <Text className="text-[10px] text-muted">
                {new Date(entry.createdAt).toLocaleString()}
              </Text>
            </View>
          ))}
          {ticket.status === 'open' || ticket.status === 'in_progress' ? (
            <View className="gap-2 rounded-3xl border border-border bg-surface p-4">
              <Input value={body} onChangeText={setBody} placeholder="Write a reply" multiline />
              <Button
                isDisabled={sending || !body.trim()}
                onPress={async () => {
                  setSending(true);
                  try {
                    await mobileDriverApi.request(`/support/tickets/${ticketId}/messages`, {
                      method: 'POST',
                      body: JSON.stringify({ body: body.trim() }),
                    });
                    setBody('');
                    await load();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Unable to send reply');
                  } finally {
                    setSending(false);
                  }
                }}
              >
                <Button.Label>{sending ? 'Sending…' : 'Send reply'}</Button.Label>
              </Button>
            </View>
          ) : null}
        </>
      ) : null}
    </AppKeyboardScrollView>
  );
}
