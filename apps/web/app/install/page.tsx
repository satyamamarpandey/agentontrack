import { INSTALL_GATED } from '../../lib/accounts-config';
import { Article } from '../content';
import { InstallGate } from './gate';
import { InstallSteps } from './steps';

export const metadata = { title: 'Install' };

export default function Install() {
  return (
    <Article title="Install AgentOnTrack">
      {INSTALL_GATED ? <InstallGate /> : <InstallSteps />}
    </Article>
  );
}
