import { PageLayout } from '../../components/app/PageLayout';
import { MyTickets } from '../../components/app/MyTickets';

export const metadata = { title: 'Мои обращения — CityEye' };

export default function MyPage() {
  return (
    <PageLayout maxWidth="max-w-[760px]">
      <MyTickets />
    </PageLayout>
  );
}
