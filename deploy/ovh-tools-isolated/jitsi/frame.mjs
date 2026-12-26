import { acceptJitsiOffer } from './launch.mjs';
// Replace this file in the isolated deployment with one that exports the attested intranet origin.
import { intranetOrigin } from './origin.mjs';

const mount = document.querySelector('#meeting');
function receive(event) {
  const meeting = acceptJitsiOffer(event, { parent: window.parent, intranetOrigin, domain: location.hostname,
    mount, meet: globalThis.JitsiMeetExternalAPI });
  if (meeting) {
    document.querySelector('#waiting').hidden = true;
    window.removeEventListener('message', receive);
  }
}
window.addEventListener('message', receive);
