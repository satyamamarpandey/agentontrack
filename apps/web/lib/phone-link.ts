import { BASE_PATH } from './accounts-config';
import { phoneTag } from './phone-tag';

/** The personal link: the short phone address plus the tag in the fragment (the fragment is never sent to a server and never appears in a Referer). */
export async function phoneLink(uid: string): Promise<string> {
  return `${location.origin}${BASE_PATH}/m/#for/${await phoneTag(uid)}`;
}

/** Where the phone controller itself lives, with the tag carried along. */
export async function controllerLink(uid: string): Promise<string> {
  return `${BASE_PATH}/dashboard/?m=1#for/${await phoneTag(uid)}`;
}
