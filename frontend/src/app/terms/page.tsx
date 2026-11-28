import type { Metadata } from 'next';
import LegalScreen from '@/components/organisms/LegalScreen';
import { legal } from '@/content/legal';

export const metadata: Metadata = {
  title: legal.terms.title,
};

export default function TermsPage() {
  return <LegalScreen page="terms" />;
}
