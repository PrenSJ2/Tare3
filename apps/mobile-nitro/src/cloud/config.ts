// T3 Connect public configuration. Tare3 compiles in none of T3's accounts: these stay empty, so
// the trial app runs signed out and pairs by link only, until the user fills in their own Clerk
// instance and relay (see docs/tare/services.md).
export const CLERK_PUBLISHABLE_KEY: string = "";
export const CLERK_RELAY_JWT_TEMPLATE: string = "";
export const RELAY_URL: string = "";

/** Whether a Clerk instance and a relay are configured, so T3 Connect sign-in can work. */
export const CLOUD_CONFIGURED = CLERK_PUBLISHABLE_KEY !== "" && RELAY_URL !== "";
