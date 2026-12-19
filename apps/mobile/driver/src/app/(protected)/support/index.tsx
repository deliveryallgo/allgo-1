import {
  useCallback,
  useEffect,
  useState } from 'react';
import { Linking,
  Text,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Input } from 'heroui-native';
import { AppEmptyState, AppKeyboardScrollView, ListRow, SkeletonCard, AppRefreshControl,
} from '@org/ui-mobile';
import { mobileDriverApi } from '../../../lib/auth';

interface SupportFaq {
  id: string;
  category: string;
  question: string;
  answer: string;
}

interface SupportConfig {
  isOnline: boolean;
  supportHours: string;
  phone: string;
  email: string;
  chatUrl?: string;
}

interface SupportResponse {
  faqs: SupportFaq[];
  config: SupportConfig;
}

interface SupportTicket {
  id: string;
  subject: string;
  status: string;
  updatedAt: string;
}

export default function DriverSupportScreen() {
  const { deliveryId, rideId } = useLocalSearchParams<{ deliveryId?: string; rideId?: string }>();
  const initialSubject = deliveryId
    ? `Issue with Delivery #${deliveryId}`
    : rideId
      ? `Issue with Ride #${rideId}`
      : '';
  const [data, setData] = useState<SupportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [subject, setSubject] = useState(initialSubject);
  const [message, setMessage] = useState('');
  const [creating, setCreating] = useState(false);
  const [ticketError, setTicketError] = useState<string | null>(null);

  useEffect(() => {
    if (initialSubject) {
      setSubject((current) => (current.trim() ? current : initialSubject));
    }
  }, [initialSubject]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [support, ticketRows] = await Promise.all([
        mobileDriverApi.request<SupportResponse>('/support/config'),
        mobileDriverApi.request<SupportTicket[]>('/support/tickets'),
      ]);
      setData(support);
      setTickets(ticketRows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load support options');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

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
      <Text className="text-xl font-bold text-foreground">AllGo Help & Support</Text>
      <View className="flex-row items-center justify-between rounded-2xl border border-border bg-surface px-4 py-3">
        <View>
          <Text className="text-xs font-medium text-muted">Support Helpline</Text>
          <Text className="text-sm font-semibold text-foreground">+91 6383364683</Text>
        </View>
        <Button
          size="sm"
          variant="secondary"
          onPress={() => void Linking.openURL('tel:+916383364683')}
        >
          <Button.Label>Call</Button.Label>
        </Button>
      </View>
      {loading ? (
        <View className="gap-3">
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : error ? (
        <AppEmptyState
          title="Unable to load support"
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
      ) : data ? (
        <>
          <View className="gap-3 rounded-3xl border border-border bg-surface p-4">
            <Text className="text-base font-bold text-foreground">Raise an issue</Text>
            <Input
              value={subject}
              onChangeText={setSubject}
              placeholder="What do you need help with?"
            />
            <Input
              value={message}
              onChangeText={setMessage}
              placeholder="Describe the issue"
              multiline
            />
            {ticketError ? <Text className="text-sm text-danger">{ticketError}</Text> : null}
            <Button
              isDisabled={creating || subject.trim().length < 3 || !message.trim()}
              onPress={async () => {
                setCreating(true);
                setTicketError(null);
                try {
                  const ticket = await mobileDriverApi.request<SupportTicket>('/support/tickets', {
                    method: 'POST',
                    body: JSON.stringify({ subject: subject.trim(), message: message.trim() }),
                  });
                  setSubject('');
                  setMessage('');
                  setTickets((current) => [ticket, ...current]);
                  router.push(`/support/tickets/${ticket.id}` as never);
                } catch (err) {
                  setTicketError(
                    err instanceof Error ? err.message : 'Unable to create support ticket',
                  );
                } finally {
                  setCreating(false);
                }
              }}
            >
              <Button.Label>{creating ? 'Sending…' : 'Send to support'}</Button.Label>
            </Button>
          </View>
          <View className="gap-2">
            <Text className="text-base font-bold text-foreground">Your support requests</Text>
            {tickets.length ? (
              tickets.map((ticket) => (
                <ListRow
                  key={ticket.id}
                  title={ticket.subject}
                  subtitle={ticket.status.replaceAll('_', ' ')}
                  onPress={() => router.push(`/support/tickets/${ticket.id}` as never)}
                />
              ))
            ) : (
              <Text className="text-sm text-muted">No support requests yet.</Text>
            )}
          </View>
          <View className="gap-1 rounded-3xl border border-border bg-surface p-4">
            <Text
              className={`text-sm font-bold ${data.config.isOnline ? 'text-success' : 'text-muted'}`}
            >
              {data.config.isOnline ? 'Support is online' : 'Support is offline'}
            </Text>
            {data.config.supportHours ? (
              <Text className="text-sm text-muted">{data.config.supportHours}</Text>
            ) : null}
          </View>
          <View className="gap-2 rounded-3xl border border-border bg-surface p-4">
            <Text className="text-base font-bold text-foreground">Contact us</Text>
            {data.config.chatUrl ? (
              <ListRow
                title="Chat with support"
                onPress={() => {
                  const url = data.config.chatUrl;
                  if (url && /^https?:\/\//i.test(url)) {
                    void Linking.openURL(url);
                  }
                }}
              />
            ) : null}
            {data.config.phone ? (
              <ListRow
                title={data.config.phone}
                subtitle="Call support"
                onPress={() => void Linking.openURL(`tel:${data.config.phone}`)}
              />
            ) : null}
            {data.config.email ? (
              <ListRow
                title={data.config.email}
                subtitle="Email support"
                onPress={() => void Linking.openURL(`mailto:${data.config.email}`)}
              />
            ) : null}
            {!data.config.phone && !data.config.email && !data.config.chatUrl ? (
              <Text className="text-sm text-muted">No contact channels are configured.</Text>
            ) : null}
          </View>
          <View className="gap-2">
            <Text className="text-base font-bold text-foreground">Frequently asked questions</Text>
            {data.faqs.length ? (
              data.faqs.map((faq) => (
                <View
                  key={faq.id}
                  className="gap-2 rounded-2xl border border-border bg-surface p-4"
                >
                  <Text className="text-sm font-semibold text-foreground">{faq.question}</Text>
                  <Text className="text-sm leading-5 text-muted">{faq.answer}</Text>
                </View>
              ))
            ) : (
              <AppEmptyState
                title="No FAQs available"
                description="Support information will appear here when published."
              />
            )}
          </View>
        </>
      ) : null}
    </AppKeyboardScrollView>
  );
}
