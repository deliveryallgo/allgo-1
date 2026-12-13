import { Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import {
  and,
  appConfig,
  asc,
  contentPages,
  eq,
  faqs,
  getDb,
  ne,
  platformBanners,
  serviceCategories,
} from '@org/database';
import { supportConfigSchema } from '@org/validation';

@Controller()
export class PlatformController {
  @Get('services')
  async getServices(@Query('homeOnly') homeOnly?: string) {
    const conditions = [ne(serviceCategories.status, 'disabled')];
    if (homeOnly === 'true') {
      conditions.push(eq(serviceCategories.showOnHome, true));
    }
    const items = await getDb()
      .select()
      .from(serviceCategories)
      .where(and(...conditions))
      .orderBy(asc(serviceCategories.sortOrder));
    return { items };
  }

  @Get('app/config')
  async getAppConfig() {
    const [slidesRow] = await getDb()
      .select({ value: appConfig.value })
      .from(appConfig)
      .where(eq(appConfig.key, 'onboardingSlides'))
      .limit(1);
    const value = slidesRow?.value;
    const onboardingSlides = Array.isArray(value)
      ? value.flatMap((entry) => {
          if (!entry || typeof entry !== 'object') return [];
          const slide = entry as Record<string, unknown>;
          if (typeof slide['title'] !== 'string') return [];
          return [{
            title: slide['title'].slice(0, 120),
            subtitle: typeof slide['subtitle'] === 'string' ? slide['subtitle'].slice(0, 240) : undefined,
            imageUrl: typeof slide['imageUrl'] === 'string' ? slide['imageUrl'] : undefined,
          }];
        })
      : [];
    return { onboardingSlides, walletTopupEnabled: false };
  }

  @Get('banners')
  async getBanners(@Query('placement') placement?: string) {
    const now = new Date();
    const conditions = [eq(platformBanners.isActive, true)];
    if (placement) {
      conditions.push(eq(platformBanners.placement, placement));
    }
    const rows = await getDb()
      .select()
      .from(platformBanners)
      .where(and(...conditions))
      .orderBy(asc(platformBanners.sortOrder));

    const items = rows.filter((b: typeof platformBanners.$inferSelect) => {
      if (b.startsAt && b.startsAt > now) return false;
      if (b.endsAt && b.endsAt < now) return false;
      return true;
    });
    return { items };
  }

  @Get('content/:slug')
  async getContentPage(@Param('slug') slug: string) {
    const [page] = await getDb()
      .select()
      .from(contentPages)
      .where(eq(contentPages.slug, slug))
      .limit(1);
    if (!page) {
      throw new NotFoundException(`Content page "${slug}" not found`);
    }
    return page;
  }

  @Get('support/config')
  async getSupportConfig() {
    const db = getDb();
    const [faqRows, [supportCfgRow]] = await Promise.all([
      db.select().from(faqs).where(eq(faqs.isActive, true)).orderBy(asc(faqs.sortOrder)),
      db.select().from(appConfig).where(eq(appConfig.key, 'support_config')).limit(1),
    ]);
    const raw = supportCfgRow?.value;
    const support = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const parsedSupport = supportConfigSchema.safeParse(support);
    let isOnline = false;
    if (parsedSupport.success) {
      try {
        const now = new Date();
        const localParts = new Intl.DateTimeFormat('en-GB', {
          timeZone: parsedSupport.data.timeZone,
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).formatToParts(now);
        const weekdayName = localParts.find((part) => part.type === 'weekday')?.value;
        const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const localDay = weekdays.indexOf(weekdayName ?? '');
        const hour = Number(localParts.find((part) => part.type === 'hour')?.value ?? -1);
        const minute = Number(localParts.find((part) => part.type === 'minute')?.value ?? -1);
        const localMinutes = hour * 60 + minute;
        const openMinutes = Number(parsedSupport.data.openTime.slice(0, 2)) * 60 + Number(parsedSupport.data.openTime.slice(3));
        const closeMinutes = Number(parsedSupport.data.closeTime.slice(0, 2)) * 60 + Number(parsedSupport.data.closeTime.slice(3));
        isOnline = parsedSupport.data.daysOpen.includes(localDay) && localMinutes >= openMinutes && localMinutes < closeMinutes;
      } catch {
        isOnline = false;
      }
    }
    return {
      faqs: faqRows,
      config: {
        isOnline,
        supportHours: parsedSupport.success ? parsedSupport.data.supportHours : '',
        phone: parsedSupport.success ? parsedSupport.data.phone : '',
        email: parsedSupport.success ? parsedSupport.data.email : '',
        chatUrl: parsedSupport.success ? parsedSupport.data.chatUrl : undefined,
      },
    };
  }
}
