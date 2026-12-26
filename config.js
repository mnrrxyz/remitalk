// Everything here is public: the client ID of a login app is not a secret.
export const ISSUER = 'https://www.remilia.net/oidc/realms/remilia';
export const CLIENT_ID = 'tpa-dm-login-test';
export const SERVER = 'wss://remitalk-server.mnrr.xyz/socket';
export const PUSH_PUBLIC_KEY = 'BJSqSbuLb4UR3LhRSo1Bcm5_7JygNZKYzxOCDd30YgBscPEBBWOnbKKne7aAENEIvrD_SmaaZ1Tp39bRqjSbRRk';
// The keys RemiliaNET signs with, copied from ISSUER/protocol/openid-connect/certs on 2026-12-26. Today's are always asked
// from RemiliaNET first. These are for proofs it signed before retiring one, and for when it does not answer. If RemiliaNET
// says that one was stolen, it has to be taken out of here.
export const REMILIA_KEYS = [
  { kid: 'Ut-XPlN-LLsJfWc4CiyKUGXF1Eg5ZpOUpkMaeOg-yYs', use: 'sig', alg: 'RS256', kty: 'RSA', e: 'AQAB', n: 'ydTtJRZJmebahJV_XtZVm8hJRbG2yBIT2-vLo5rL8WdBbLOej33B8qdv9V3fQYftmGJfx0BSkEcztXeUE0WINgYw0-nqpdmlri0MboaJ8KlutkCg4Fox0nzJekS3uj3yXq21qChISrOXIMRTYyVvrOn3HMMNvAfBdzl-8hN_9jti-w6KJK21VdCBdmBN5m7F_TuXYw4a3oCC1lO9DYEnhj49rykcnZuUddv6gTHfSk1hK4gLIOB6d9d7__Sof06V4xzLi-H1AQMmS_dbnpw_g0sP8BGI1ifROGmnKSwct_SOrBVjC4-48BI_E1Y2EBYI02pbkAvsxPdB7ZydLoV2mw' },
  { kid: 'ByWukNyyjc62ofwilxNlW94j60nvWVbz_W372d4tBvM', use: 'sig', alg: 'EdDSA', kty: 'OKP', crv: 'Ed25519', x: 'VinuiHWCCOy0VUzEO04EhCfCju9ZzGtOEnXlfM2dVbc' },
];
