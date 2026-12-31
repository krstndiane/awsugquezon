/// <reference types="astro/client" />
interface ImportMetaEnv {
  readonly LOCAL_LOGIN: boolean;
  readonly PUBLIC_COGNITO_DOMAIN?: string;
  readonly PUBLIC_COGNITO_CLIENT_ID?: string;
  readonly PUBLIC_SITE_ORIGIN?: string;
  readonly PUBLIC_CONTACT_EMAIL?: string;
  readonly PUBLIC_SOCIAL_LINKS?: string;
  readonly PUBLIC_DPO_NAME?: string;
}
