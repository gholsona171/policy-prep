/* Public configuration, one source for both builds. tools/build.mjs rewrites the ENV
   line (and nothing else) for dist/prod; the source tree runs as the test copy.

   The anon key is public by design: what a signed-in user may read or write is decided
   by row level security in the database, not by keeping this string secret. It is the
   same legacy JWT anon key the live app uses (see pwa/config.js for why not the newer
   sb_publishable_ format). Never put a service key or any password in this file. */

export const ENV = 'prod';

const ENVS = {
  /* The private test copy. Its own session key, so signing out here never signs the
     live app out; the device key is shared on purpose (one phone is one device). */
  test: {
    NS: 'pptest-',
    SESSION_KEY: 'pptest-session',
    SHELL_CACHE_PREFIX: 'pptest-shell-',
    AUDIO_CACHE: 'pptest-audio-v1',
    TEST_COPY: true,
    ALLOW_SIGNUP: false,         // sign-in only
    PREFS_KEY: 'pptest-prefs',   // personal settings, this copy only
    /* The test archive's own storage (tools/build.mjs swaps these into archive/), so the
       test copy can never overwrite or wipe the live app's local data on the same site. */
    ARCHIVE: {
      localStorage: ['pptest-archive-v1', 'pptest-archive-read', 'pptest-archive-audio-lru'],
      indexedDB: 'pptest-archive',
      audioCache: 'pptest-archive-audio-v2',
    },
  },
  /* What goes to the live address at the switch. The new courses keep their own keys
     (pp2-), but the sign-in session is the live app's, so nobody is signed out. */
  prod: {
    NS: 'pp2-',
    SESSION_KEY: 'policy-prep-session',
    SHELL_CACHE_PREFIX: 'policy-prep-b',
    AUDIO_CACHE: 'pp2-audio-v1',
    TEST_COPY: false,
    ALLOW_SIGNUP: true,          // still subject to app_settings.allow_self_signup
    PREFS_KEY: 'policy-prep-prefs', // the archive's own key: one setting for both sides
    /* The archive here IS the live app's storage, names unchanged, so customers keep
       their progress and sign-in across the switch. */
    ARCHIVE: {
      localStorage: ['policy-prep-v1', 'policy-prep-read', 'policy-prep-audio-lru'],
      indexedDB: 'policy-prep',
      audioCache: 'policy-prep-audio-v2',
    },
  },
};

const E = ENVS[ENV];
export const {
  NS, SESSION_KEY, SHELL_CACHE_PREFIX, AUDIO_CACHE, TEST_COPY, ALLOW_SIGNUP, PREFS_KEY, ARCHIVE,
} = E;

/** Build number. The update push compares it with app_release.min_build. */
export const BUILD = 107;
export const APP_VERSION = `build ${BUILD}${TEST_COPY ? ' (test)' : ''}`;

/** One phone is one device for every build and the live app: the lock is per phone. */
export const DEVICE_KEY = 'policy-prep-device';

export const SUPABASE_URL = 'https://xmbiqxdozrysvoqxdbns.supabase.co';
export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhtYmlxeGRvenJ5c3ZvcXhkYm5zIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODcyNTc1NTQsImV4cCI6MjEwMjgzMzU1NH0.OrJBNy0LZ1AOqJYiAKDgFUA-uEJuELdaVZX_QvqwKVI';
