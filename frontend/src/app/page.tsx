import StartScreen from '@/components/organisms/StartScreen';
import { invitations } from '@/data/fixtures';
import { env } from '@/env';

// 샘플은 fixture 초대장만 보여 준다. api 모드에서 발행된 초대장 목록(추측하기 어려운 링크)을 홈에 노출하지 않는다.
export default function HomePage() {
  const samples = env.dataSource === 'fixture' ? invitations : [];
  return (
    <StartScreen
      samples={samples.map((invitation) => ({
        slug: invitation.slug,
        label: `${invitation.groom.name} · ${invitation.bride.name} (${invitation.slug})`,
      }))}
    />
  );
}
