import { PageLayout } from '../../../components/app/PageLayout';
import { TicketStatus } from '../../../components/app/TicketStatus';

export const metadata = { title: 'Статус обращения — CityEye' };

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return String(value);
  }
}

export default async function StatusPage({ params }) {
  const { code } = await params;
  return (
    <PageLayout maxWidth="max-w-[760px]">
      <TicketStatus code={safeDecode(code)} />
    </PageLayout>
  );
}
