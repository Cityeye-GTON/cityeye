'use client';

import { useRouter } from 'next/navigation';
import FeedTab from '../tabs/FeedTab';
import { PageLayout } from './PageLayout';
import { useReportsResource } from './useRouteData';

export default function FeedPageClient() {
  const router = useRouter();
  const { reports, loading } = useReportsResource({ limit: 120, view: 'feed' });

  return (
    <PageLayout maxWidth="max-w-[1440px]">
      <FeedTab
        reports={reports}
        loading={loading}
        onOpenReportOnMap={(report) => router.push(`/map?report=${encodeURIComponent(report.id)}`)}
      />
    </PageLayout>
  );
}
