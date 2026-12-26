import { ACCOUNTS_ENABLED, INSTALL_GATED } from '../../lib/accounts-config';
import { Article } from '../content';
import Link from '../link';
import { RELEASE_PUBLISHED } from '../../lib/release';

export const metadata = { title: 'Terms' };

export default function Terms() {
  return (
    <Article title="Terms" intro="Effective December 25, 2026. Please read them before you install or apply.">
      <p>These terms are between you and the maintainer of AgentOnTrack, Satyam Adharchandra Pandey (“we”, “us”). By installing or using AgentOnTrack, applying for early access or creating an account, you accept them. If you do not accept them, do not use it. If you use it for an organization, you confirm that you may accept them on its behalf.</p>

      <h2>In short</h2>
      <ul>
        <li>You run AI agents on your computer, with your accounts, at your own risk.</li>
        <li>You are responsible for following the terms of your AI provider, and for what it charges you.</li>
        <li>AgentOnTrack reduces some risks. It does not catch everything. Keep backups, and review what your agents do.</li>
        <li>It is a free preview, provided as it is, without warranty.</li>
      </ul>

      <h2>1. The software and its licence</h2>
      <p>{RELEASE_PUBLISHED ? 'The software is licensed under the Apache License 2.0, which comes with it.' : 'The Apache License 2.0 will apply to the software once it is published.'} These terms cover the website, early access and accounts, and explain the risks of using the software. They do not take away any right that licence gives you. Where the two differ about the software, the licence applies.</p>

      <h2>2. Your AI provider</h2>
      <ul>
        <li>You use Claude Code, Codex and any other agent under <b>your own account</b> and your own agreement with its provider. AgentOnTrack includes no model access and does not pool, proxy or resell it.</li>
        <li><b>You are responsible</b> for reading and following your provider's terms, usage policies and limits, and for checking that your way of using AgentOnTrack is allowed on your plan. That matters most for automated, repeated, unattended, hosted or commercial use.</li>
        <li><b>Auto-start runs an agent with nobody there.</b> This feature is in the source and not yet in any download. It is off by default, and you turn it on at your computer. While it is on, a Claude Code or Codex task you queued for it starts once, by itself, when that agent&apos;s usage limit resets, using your subscription login or key. AgentOnTrack does not queue or start that task again. No provider has confirmed that its terms allow this, and some makers&apos; terms bar or limit automated use. You decide whether to turn it on, and you carry the risk, including a limited, suspended or closed account, usage and charges, and whatever the agent does.</li>
        <li>Neither Anthropic nor OpenAI has confirmed that its terms allow every way a tool like this can start its agent. OpenAI's documentation says the ChatGPT login Codex uses here is not permitted for commercial or hosted services. AgentOnTrack is not offered as either, and you must not use that login to build one.</li>
        <li><b>Other agents</b> have their own conditions, and you must meet them. As read on December 25, 2026: the Qwen and Kimi subscriptions are limited to personal or interactive use; GitHub calls the way Copilot CLI is started here a public preview, with its own terms; Cursor's policy bars automated access; Gemini CLI no longer accepts free, Pro or Ultra Google logins; and Anthropic restricts other tools, such as OpenCode, Goose, Cline or Hermes, from using a Claude subscription. These are our reading of pages that can change, not advice, and not every maker's page could be read in full.</li>
        <li>A provider can limit, suspend or close your account, change its terms, or charge you. Those are risks you accept, and they are between you and the provider.</li>
        <li>AgentOnTrack is an independent project. It is not affiliated with, endorsed by or sponsored by Anthropic, OpenAI or any other provider. Product names belong to their owners.</li>
      </ul>

      <h2>3. What your agents do</h2>
      <ul>
        <li>AI agents make mistakes. They can delete or change files, run commands, expose information, spend money and write wrong or insecure code.</li>
        <li>Approvals, checks and records depend on hooks in other programs. They can miss an action, and a passed check does not prove that work is correct.</li>
        <li>You are responsible for the projects you connect, the actions you approve, the checks you choose, and reviewing the result before you rely on it.</li>
        <li><b>Folders you grant to your phones</b> (in the source, not yet in any download). Whoever holds an approved phone can see folder names there and, if you allowed it, start agents. Granting access to a folder or a whole drive is your choice, and you carry the risk. Keeping an agent inside one folder is not a sandbox.</li>
        <li>Keep your own backups. Do not use it where a failure could hurt someone or cause serious damage.</li>
      </ul>

      <h2>4. Preview software</h2>
      <p>This is a pre-release. It can break, lose data, change or stop at any time, and we do not promise support, uptime or a finished version. AgentOnTrack's own scripts are not code-signed. It has been tested by the project itself and has not been reviewed by an independent party.</p>

      {INSTALL_GATED ? <><h2>5. Early access</h2><p>During early access the guided install and this site's dashboard connection step are offered to invited testers. An invitation is personal, works once and expires; access can be withdrawn at any time. The source code and releases remain public under their licence.</p></> : null}

      <h2>{INSTALL_GATED ? 6 : 5}. Acceptable use</h2>
      <p>Do not use AgentOnTrack or this website to break the law, to harm others, to reach systems or data you have no permission to use, to get around a provider's limits or safeguards, or to attack or overload this website. Only connect projects you have the right to work on.</p>

      <h2>{INSTALL_GATED ? 7 : 6}. {ACCOUNTS_ENABLED ? 'Accounts and data' : 'Data'}</h2>
      <p>{ACCOUNTS_ENABLED ? 'Nothing of yours runs on a server of ours. Accounts on this site (early access, profile, optional cloud features) are stored in Firebase, under Google\'s terms. Give correct details, and keep your password to yourself.' : 'There are no accounts and no hosted service.'} The <Link href="/privacy">privacy page</Link> says what is stored. The website's demo shows invented data and is labelled so. Benchmarks on this site are self-run on our own test projects, and say nothing certain about yours.</p>

      <h2>{INSTALL_GATED ? 8 : 7}. No warranty</h2>
      <p>To the fullest extent the law allows, AgentOnTrack and this website are provided “as is” and “as available”, without warranties of any kind, express or implied, including merchantability, fitness for a particular purpose, title, non-infringement, accuracy, security and uninterrupted operation. You use them at your own risk.</p>

      <h2>{INSTALL_GATED ? 9 : 8}. Limit of liability</h2>
      <p>To the fullest extent the law allows, we are not liable for any indirect, incidental, special, consequential or punitive damages, or for lost profits, lost or damaged data, lost business, provider charges, suspended or closed provider accounts, or anything an AI agent does, whatever the legal basis and even if we were told it could happen. Our total liability for everything connected with AgentOnTrack is limited to what you paid us for it in the twelve months before the claim. It is currently free, so that amount is zero.</p>
      <p>Some places do not allow some of these limits. Nothing here limits liability that cannot be limited by law, or takes away rights you have as a consumer.</p>

      <h2>{INSTALL_GATED ? 10 : 9}. Claims caused by your use</h2>
      <p>If you use AgentOnTrack for a business or organization, then to the extent the law allows, you will cover claims, losses and reasonable costs that someone else brings against us because you broke these terms, broke your provider's terms, or infringed someone's rights.</p>

      <h2>{INSTALL_GATED ? 11 : 10}. Changes and ending</h2>
      <p>You can stop at any time: uninstall the program{ACCOUNTS_ENABLED ? ' and delete your account on the account page' : ''}. We can change or stop the website and early access. If these terms change, the date at the top changes, and using AgentOnTrack after that means you accept the new version. If one part cannot be enforced, the rest still applies.</p>

      <h2>{INSTALL_GATED ? 12 : 11}. Questions</h2>
      <p>Use the <Link href="/feedback">feedback page</Link>.</p>
    </Article>
  );
}
