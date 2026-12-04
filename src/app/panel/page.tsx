import type { Metadata } from 'next';
import ControlPanel from '@/components/panel/ControlPanel';

// Served only at panel.<domain> (the Worker hides /panel on every other host).
export const metadata: Metadata = {
  title: 'FHH Panel',
  description: 'Free Hosting Hub control panel.',
  robots: { index: false, follow: false },
};

export default function PanelPage() {
  return <ControlPanel />;
}
