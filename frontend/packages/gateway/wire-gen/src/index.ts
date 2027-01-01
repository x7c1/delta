// TypeScript bindings generated from the backend's wire contract (the
// `delta-wire` crate). Everything under `generated/` is written by
// `make gen`; the barrel and the small hand-maintained helpers next to it
// (`content-block.ts`, `send-request.ts`) only narrow the generated types
// and record contract facts ts-rs cannot express (a serde field default) —
// they never restate the wire shapes.

export type { SessionEvent } from './generated/SessionEvent';
export { EVENT_KINDS, type SessionEventKind } from './generated/event-kinds';

export type { CommsFrame } from './generated/CommsFrame';
export type { CommsDirection } from './generated/CommsDirection';
export type { CommsFrameKind } from './generated/CommsFrameKind';
export type { StatusSnapshot } from './generated/StatusSnapshot';
export type { RateLimitWindow } from './generated/RateLimitWindow';

export type { Session } from './generated/Session';
export type { SessionStatus } from './generated/SessionStatus';
export type { AgentProvider } from './generated/AgentProvider';
export type { Thread } from './generated/Thread';
export type { Message } from './generated/Message';
export type { MessageRole } from './generated/MessageRole';
export type { ContentBlock } from './generated/ContentBlock';
export type { Send } from './generated/Send';
export type { SendStatus } from './generated/SendStatus';

export type { SessionListItem } from './generated/SessionListItem';
export type { SessionsResponse } from './generated/SessionsResponse';
export type { ThreadsResponse } from './generated/ThreadsResponse';
export type { MessagesResponse } from './generated/MessagesResponse';
export type { CreateSendRequest } from './generated/CreateSendRequest';
export type { SendResponse } from './generated/SendResponse';
export type { SendsResponse } from './generated/SendsResponse';
export type { OpenCwdRequest } from './generated/OpenCwdRequest';
export type { OpenPathRequest } from './generated/OpenPathRequest';
export type { OpenablePathResponse } from './generated/OpenablePathResponse';
export type { PermissionDecision } from './generated/PermissionDecision';
export type { PermissionDecisionRequest } from './generated/PermissionDecisionRequest';
export type { QuestionAnswerRequest } from './generated/QuestionAnswerRequest';
export type { QuestionCancelRequest } from './generated/QuestionCancelRequest';
export type { Turn } from './generated/Turn';
export type { PendingPermission } from './generated/PendingPermission';
export type { FileChangeDetail } from './generated/FileChangeDetail';
export type { FileChange } from './generated/FileChange';
export type { FileChangeKind } from './generated/FileChangeKind';
export type { PendingQuestion } from './generated/PendingQuestion';
export type { RunningSubagent } from './generated/RunningSubagent';
export type { TurnPhase } from './generated/TurnPhase';
export type { WorkdirEntry } from './generated/WorkdirEntry';
export type { WorkdirListResponse } from './generated/WorkdirListResponse';
export type { RecentWorkdirItem } from './generated/RecentWorkdirItem';
export type { WorkdirRecentResponse } from './generated/WorkdirRecentResponse';
export type { RepositoryClone } from './generated/RepositoryClone';
export type { RepositoryEntry } from './generated/RepositoryEntry';
export type { RepositoriesResponse } from './generated/RepositoriesResponse';
export type { CloneRoot } from './generated/CloneRoot';
export type { CloneRootsResponse } from './generated/CloneRootsResponse';
export type { CreateCloneRootRequest } from './generated/CreateCloneRootRequest';
export type { CloneRepositoryRequest } from './generated/CloneRepositoryRequest';
export type { RepositoryRef } from './generated/RepositoryRef';
export type { PullRequest } from './generated/PullRequest';
export type { PullRequestsResponse } from './generated/PullRequestsResponse';
export type { GithubRepository } from './generated/GithubRepository';
export type { GithubRepositoriesResponse } from './generated/GithubRepositoriesResponse';
export type { GithubRepositoryLookupResponse } from './generated/GithubRepositoryLookupResponse';
export type { ProviderAvailability } from './generated/ProviderAvailability';
export type { ProviderCapabilities } from './generated/ProviderCapabilities';
export type { LaunchOptionStyle } from './generated/LaunchOptionStyle';
export type { ProvidersResponse } from './generated/ProvidersResponse';
export type { GitRepoResponse } from './generated/GitRepoResponse';
export type { GitBranchesResponse } from './generated/GitBranchesResponse';
export type { WorktreeSpec } from './generated/WorktreeSpec';
export type { LaunchTrustRequest } from './generated/LaunchTrustRequest';
export type { LaunchTrustResponse } from './generated/LaunchTrustResponse';
export type { AgentConfigChange } from './generated/AgentConfigChange';
export type { AgentSettingsConfirmation } from './generated/AgentSettingsConfirmation';
export type { ConfirmAgentSettingsRequest } from './generated/ConfirmAgentSettingsRequest';
export type { WorktreeStartPoint } from './generated/WorktreeStartPoint';
export type { LaunchOption } from './generated/LaunchOption';
export type { LaunchOptionsResponse } from './generated/LaunchOptionsResponse';
export type { CreateLaunchOptionRequest } from './generated/CreateLaunchOptionRequest';
export type { UpdateLaunchOptionRequest } from './generated/UpdateLaunchOptionRequest';
export type { PromptTemplate } from './generated/PromptTemplate';
export type { PromptTemplatesResponse } from './generated/PromptTemplatesResponse';
export type { CreatePromptTemplateRequest } from './generated/CreatePromptTemplateRequest';
export type { UpdatePromptTemplateRequest } from './generated/UpdatePromptTemplateRequest';
export type { ErrorBody } from './generated/ErrorBody';
export type { FailureLevel } from './generated/FailureLevel';
export type { FailureReportRequest } from './generated/FailureReportRequest';
export type { VersionResponse } from './generated/VersionResponse';
export type { AuthCodeResponse } from './generated/AuthCodeResponse';
export type { AuthExchangeRequest } from './generated/AuthExchangeRequest';
export type { AuthExchangeResponse } from './generated/AuthExchangeResponse';
export type { LatestReleaseResponse } from './generated/LatestReleaseResponse';
export type { NewerRelease } from './generated/NewerRelease';
export type { UpdateDownload } from './generated/UpdateDownload';
export type { UpdateInstall } from './generated/UpdateInstall';
export type { InstallUnavailable } from './generated/InstallUnavailable';
export type { ManualInstall } from './generated/ManualInstall';
export type { UpdateOffer } from './generated/UpdateOffer';
export type { StorageFile } from './generated/StorageFile';
export type { StorageResponse } from './generated/StorageResponse';
export type { StorageWorktree } from './generated/StorageWorktree';
export type { StorageWorktreeBranch } from './generated/StorageWorktreeBranch';
export type { StorageWorktreesResponse } from './generated/StorageWorktreesResponse';
export type { StorageDeltaClone } from './generated/StorageDeltaClone';
export type { StorageDeltaCloneSession } from './generated/StorageDeltaCloneSession';
export type { StorageDeltaCloneSessionState } from './generated/StorageDeltaCloneSessionState';
export type { StorageDeltaClonesResponse } from './generated/StorageDeltaClonesResponse';
export type { StorageDeltaCloneSize } from './generated/StorageDeltaCloneSize';
export type { StorageDeltaCloneSizesResponse } from './generated/StorageDeltaCloneSizesResponse';
export type { RemoveDeltaCloneRequest } from './generated/RemoveDeltaCloneRequest';
export type { RemoveDeltaCloneResponse } from './generated/RemoveDeltaCloneResponse';
export type { RemoveWorktreeRequest } from './generated/RemoveWorktreeRequest';
export type { DeleteSnapshotRequest } from './generated/DeleteSnapshotRequest';
export type { PruneStatus } from './generated/PruneStatus';
export type { PruneSessionsRequest } from './generated/PruneSessionsRequest';
export type { PruneSessionsResponse } from './generated/PruneSessionsResponse';
export type { PrunePreviewResponse } from './generated/PrunePreviewResponse';
export type { SkippedSession } from './generated/SkippedSession';
export type { SkipReason } from './generated/SkipReason';
export type { KeptItem } from './generated/KeptItem';
export type { RemovedItem } from './generated/RemovedItem';
export type { RemoveSessionResponse } from './generated/RemoveSessionResponse';
export type { KeepReason } from './generated/KeepReason';
export type { DiskItemKind } from './generated/DiskItemKind';
export type { EraseResponse } from './generated/EraseResponse';
export type { ErasedItems } from './generated/ErasedItems';

// The boards in a session's working directory: the shapes the browser's
// `/api/sessions/{id}/boards` and `/api/sessions/{id}/board` answer, shared
// with the agent's board API (`/board/*`).
export type { Board } from './generated/Board';
export type { BoardGroup } from './generated/BoardGroup';
export type { BoardLane } from './generated/BoardLane';
export type { BoardNode } from './generated/BoardNode';
export type { BoardEdge } from './generated/BoardEdge';
export type { BoardEntry } from './generated/BoardEntry';
export type { BoardListResponse } from './generated/BoardListResponse';
export type { BoardResponse } from './generated/BoardResponse';
export type { BoardOp } from './generated/BoardOp';
export type { BoardOpsRequest } from './generated/BoardOpsRequest';
export type { BoardOpsResponse } from './generated/BoardOpsResponse';
export type { BoardApplied } from './generated/BoardApplied';
export type { BoardErrorBody } from './generated/BoardErrorBody';
export type { CreateBoardRequest } from './generated/CreateBoardRequest';
export type { BoardChangeAuthor } from './generated/BoardChangeAuthor';

// The discussions on a board's nodes, edges, lanes and groups, as the
// browser's `/api/sessions/{id}/board/discussions…` reads and writes them.
export type { Comment } from './generated/Comment';
export type { CommentAuthor } from './generated/CommentAuthor';
export type { CommentRequest } from './generated/CommentRequest';
export type { CommentTarget } from './generated/CommentTarget';
export type { CommentTargetKind } from './generated/CommentTargetKind';
export type { CommentTargetRef } from './generated/CommentTargetRef';
export type { NodeMention } from './generated/NodeMention';
export type { EdgeMention } from './generated/EdgeMention';
export type { Discussion } from './generated/Discussion';
export type { DiscussionEntry } from './generated/DiscussionEntry';
export type { SessionCommentRequest } from './generated/SessionCommentRequest';
export type { SessionDiscussion } from './generated/SessionDiscussion';
export type { AgentNotice } from './generated/AgentNotice';
export type { SessionDiscussionEntry } from './generated/SessionDiscussionEntry';
export type { SessionDiscussionsResponse } from './generated/SessionDiscussionsResponse';
export type { SessionStartDiscussionRequest } from './generated/SessionStartDiscussionRequest';
export type { StartDiscussionRequest } from './generated/StartDiscussionRequest';

// The board pane's kept layout of a board, by board id
// (`/api/boards/{board_id}/layout`).
export type { BoardLayout } from './generated/BoardLayout';
export type { SaveBoardLayoutRequest } from './generated/SaveBoardLayoutRequest';

export type {
  TextBlock,
  ThinkingBlock,
  ToolUseBlock,
  ToolResultBlock,
  OtherBlock,
} from './content-block';
export type {
  SendToThread,
  SendToNewSession,
  SendToNewSessionInWorkdir,
  SendToNewSessionInRepository,
  SendRequest,
} from './send-request';
export { PROVIDER_WIRE_DEFAULT } from './send-request';
