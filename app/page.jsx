import DirectionPicker from '../components/directions/DirectionPicker';
import { HomeOverview } from '../components/app/HomeOverview';
import { IS_PUBLIC_SITE } from '../lib/site';

/** The residents' site opens on the overview of a place; staff sites on the picker. */
export default function HomePage() {
  return IS_PUBLIC_SITE ? <HomeOverview /> : <DirectionPicker />;
}
