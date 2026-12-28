// Where Tare3 itself lives. Tare3 is an unofficial fork based on the T3 Code source code; it points
// its update feed, release notes, docs and bug reports here, never at T3's services.

export const TARE3_REPOSITORY = "PrenSJ2/Tare3";
const TARE3_DEFAULT_BRANCH = "tare";
export const TARE3_REPOSITORY_URL = `https://github.com/${TARE3_REPOSITORY}`;
export const TARE3_RELEASES_URL = `${TARE3_REPOSITORY_URL}/releases`;
export const TARE3_NEW_ISSUE_URL = `${TARE3_REPOSITORY_URL}/issues/new`;

/** A file in the Tare3 repository's default branch, such as `docs/user/faq.md`. */
export const tare3DocUrl = (path: string): string =>
  `${TARE3_REPOSITORY_URL}/blob/${TARE3_DEFAULT_BRANCH}/${path.replace(/^\/+/, "")}`;

// Tare3 is not covered by T3's privacy policy; this explains what it sends, and where.
export const TARE3_PRIVACY_URL = `${tare3DocUrl("docs/tare/services.md")}#analytics-and-feedback`;

// Tare3 is not on the App Store or Google Play, so the phone apps never ask for a rating or offer a
// store update. The store pages in client-runtime's appStore.ts are still T3 Code's: replace them
// before turning this on.
export const TARE3_HAS_STORE_LISTING: boolean = false;

/** The raw bytes of a file in the Tare3 repository's default branch. */
export const tare3RawFileUrl = (path: string): string =>
  `https://raw.githubusercontent.com/${TARE3_REPOSITORY}/${TARE3_DEFAULT_BRANCH}/${path.replace(/^\/+/, "")}`;

/** Installs the Tare3 CLI from the scripts in the repository. */
export const TARE3_INSTALL_SH_URL = tare3RawFileUrl("scripts/install.sh");
export const TARE3_INSTALL_PS1_URL = tare3RawFileUrl("scripts/install.ps1");
/** What to run for a current `tare3`: Tare3 is not on npm, so there is no `npx` way to get one. */
export const tare3InstallCommand = (windows: boolean): string =>
  windows ? `irm ${TARE3_INSTALL_PS1_URL} | iex` : `curl -fsSL ${TARE3_INSTALL_SH_URL} | sh`;
