'use client';

import { useRouter } from 'next/navigation';
import FeedTab from '../tabs/FeedTab';
import { useCityEye } from './CityEyeProvider';
import { PageLayout } from './PageLayout';
import { hrefForTab } from '../../lib/client/routes';
import { useReportsResource } from './useRouteData';

export default function FeedPageClient() {
  const router = useRouter();
  const { user } = useCityEye();
  const { reports } = useReportsResource({ limit: 120, view: 'feed' });

  return (
    <PageLayout maxWidth="max-w-[1440px]">
      <FeedTab
        reports={reports}
        user={user}
        onTabChange={(tabId) => router.push(hrefForTab(tabId))}
        onOpenReportOnMap={(report) => router.push(`/map?report=${encodeURIComponent(report.id)}`)}
      />
    </PageLayout>
  );
}
