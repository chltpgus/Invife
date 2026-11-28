import HostBar from '@/components/molecules/HostBar';
import { legal, type LegalPage } from '@/content/legal';

interface LegalScreenProps {
  page: LegalPage;
}

const LegalScreen = ({ page }: LegalScreenProps) => {
  const doc = legal[page];
  return (
    <main className="app-root">
      <HostBar title={doc.title} backHref="/" backLabel="시작" />
      <div className="ed-page ed-stack">
        <p className="ed-badge is-warn">{legal.preparing}</p>
        <p>{doc.body}</p>
      </div>
    </main>
  );
};

export default LegalScreen;
