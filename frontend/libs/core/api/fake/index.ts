// Fake admin APIs (R-32-23): only specs and the development configuration of the admin import this entry point.

export * from '../../contexts/accounts/api/fake/fake-auth';
export * from '../../contexts/accounts/api/fake/fake-me';
export * from '../../contexts/accounts/api/fake/fake-users';
export * from '../../contexts/content/api/fake/fake-content-administration';
export * from '../../contexts/content/api/fake/fake-editor-pages';
export * from '../../contexts/email/api/fake/fake-mail-account';
export * from '../../contexts/email/api/fake/fake-mail-deliverability';
export * from '../../contexts/email/api/fake/fake-outbox';
export * from '../../contexts/media/api/fake/fake-media';
export * from '../../contexts/website/api/fake/fake-legal';
export * from '../../contexts/website/api/fake/fake-operator';
export * from '../../contexts/website/api/fake/fake-settings';
export * from './fake-api';
export * from './fake-health';
export * from './fake-modules';
