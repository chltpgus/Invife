import type { Metadata } from 'next';
import LegalScreen from '@/components/organisms/LegalScreen';
import { legal } from '@/content/legal';

export const metadata: Metadata = {
  title: legal.privacy.title,
};

export default function PrivacyPage() {
  return <LegalScreen page="privacy" />;
}
