import Link from 'next/link';
import { legal, type LegalPage } from '@/content/legal';

const HREF: Record<LegalPage, string> = {
  terms: '/terms/',
  privacy: '/privacy/',
};

const LegalNotice = () => {
  return (
    <p className="ed-caption">
      {legal.notice.split(/\{(terms|privacy)\}/).map((part, index) => {
        if (part !== 'terms' && part !== 'privacy') return part;
        return (
          <Link key={`${part}-${index}`} href={HREF[part]}>
            {legal[part].title}
          </Link>
        );
      })}
    </p>
  );
};

export default LegalNotice;
