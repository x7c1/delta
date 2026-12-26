import { FailureReportEndpoints } from './failure-report-endpoints';

export type { ApiClientOptions } from './http-transport';
export type { PullRequestLens } from './repository-endpoints';

/**
 * The client for the Delta server's REST surface, returning the generated
 * `@delta/wire-gen` types.
 *
 * The transport (base URL, bearer token, error handling) lives in
 * `http-transport.ts`, and the endpoints in one module per resource. Each of
 * those is a class extending the previous one, so this class carries every
 * endpoint as its own method:
 *
 * `ApiTransport` → `SessionEndpoints` → `SendEndpoints` → `BoardEndpoints` →
 * `WorkdirEndpoints` → `RepositoryEndpoints` → `LaunchOptionEndpoints` →
 * `PromptTemplateEndpoints` → `ReleaseEndpoints` → `StorageEndpoints` →
 * `FailureReportEndpoints` → `ApiClient`.
 *
 * A new endpoint goes into the module of its resource; a new resource becomes
 * a new link at the end of the chain.
 */
export class ApiClient extends FailureReportEndpoints {}
