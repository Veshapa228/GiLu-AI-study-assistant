// Public landing page: what GiLu does, for visitors who are not signed in.

import { redirectIfAuthenticated } from '../api/auth.js';
import { mountAuthShell } from '../components/auth-shell.js';
import { samplePaper } from '../components/paper.js';

document.getElementById('welcome-paper').append(samplePaper());
mountAuthShell({ titleKey: 'welcome.documentTitle' });
void redirectIfAuthenticated().catch(() => {
  // The server cannot say who this is right now: the page is still useful as it is.
});
