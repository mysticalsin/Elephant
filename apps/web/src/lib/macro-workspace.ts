import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookingRecord, SchedulingPoolRecord } from '@vision/gtm-contract';
import { gtmV2Fetch } from './gtm-v2';

export type MacroMentionKind =
  | 'company'
  | 'contact'
  | 'deal'
  | 'channel'
  | 'doc'
  | 'task'
  | 'envelope'
  | 'landing'
  | 'video'
  | 'agent';

export interface MacroMention {
  kind: MacroMentionKind;
  id: string;
  label: string;
  subtitle?: string | undefined;
  href: string;
}

export interface MacroReaction {
  emoji: string;
  users: string[];
}

export interface MacroAttachment {
  kind: 'link' | 'file' | 'video' | 'envelope' | 'landing';
  label: string;
  href: string;
}

export interface MacroChannel {
  id: string;
  tenant_id: string;
  slug: string;
  name: string;
  kind: 'channel' | 'dm';
  topic: string;
  member_emails: string[];
  pinned: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface MacroChannelSummary extends MacroChannel {
  message_count: number;
  thread_count: number;
  unread_count: number;
  latest_message_preview: string | null;
  latest_message_at: string | null;
  latest_author: string | null;
}

export interface MacroChannelMessage {
  id: string;
  tenant_id: string;
  channel_id: string;
  parent_id: string | null;
  author_id: string;
  author_name: string;
  author_email: string;
  author_role: 'founder' | 'ai' | 'system';
  body: string;
  mentions: MacroMention[];
  reactions: MacroReaction[];
  attachments: MacroAttachment[];
  converted_task_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface MacroMessageThread {
  root: MacroChannelMessage;
  replies: MacroChannelMessage[];
}

export interface MacroChannelMessagesResponse {
  channel: MacroChannel;
  messages: MacroChannelMessage[];
  threads: MacroMessageThread[];
}

export interface PostMacroMessageResponse {
  message: MacroChannelMessage;
  ai_reply: MacroChannelMessage | null;
}

export interface MacroDoc {
  id: string;
  tenant_id: string;
  title: string;
  folder: string;
  tags: string[];
  content_md: string;
  mentions: MacroMention[];
  author_name: string;
  author_email: string;
  updated_by: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
}

export interface RunDocPromptResponse {
  generated_md: string;
  doc: MacroDoc;
  engine: 'edge-ai' | 'grounded-synthesis';
}

export type MacroTaskStatus = 'todo' | 'in_progress' | 'done';
export type MacroTaskPriority = 'urgent' | 'high' | 'medium' | 'low';

export interface MacroTaskSourceRef {
  kind: 'chat' | 'deal' | 'doc' | 'envelope' | 'landing';
  id: string;
  label: string;
  href: string;
}

export interface MacroTaskScheduledSlot {
  start_time: string;
  end_time: string;
  duration_minutes: number;
}

export interface MacroTask {
  id: string;
  tenant_id: string;
  title: string;
  description: string;
  status: MacroTaskStatus;
  priority: MacroTaskPriority;
  assignee_name: string;
  assignee_email: string;
  due_date: string | null;
  scheduled_slot: MacroTaskScheduledSlot | null;
  source_ref: MacroTaskSourceRef | null;
  tags: string[];
  mentions: MacroMention[];
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface MacroCalendarEvent {
  id: string;
  kind: 'booking' | 'task';
  title: string;
  start_time: string;
  end_time: string;
  status: string;
  owner_label: string;
  attendee_label?: string | undefined;
  href: string;
  source_id: string;
  priority?: MacroTaskPriority | undefined;
  meeting_url?: string | undefined;
  pool_id?: string | null | undefined;
}

export interface MacroCalendarFeed {
  events: MacroCalendarEvent[];
  bookings: BookingRecord[];
  pools: SchedulingPoolRecord[];
  scheduled_tasks: MacroTask[];
}

export interface MacroReferenceItem {
  source_kind: 'chat' | 'doc' | 'task';
  source_id: string;
  title: string;
  snippet: string;
  href: string;
  author_name: string;
  occurred_at: string;
}

export interface MacroReferencesResponse {
  kind: string;
  id: string;
  references: MacroReferenceItem[];
}

export const macroKeys = {
  all: ['macro-workspace'] as const,
  channels: () => ['macro-workspace', 'channels'] as const,
  messages: (channelId: string) => ['macro-workspace', 'messages', channelId] as const,
  docs: () => ['macro-workspace', 'docs'] as const,
  tasks: () => ['macro-workspace', 'tasks'] as const,
  calendar: () => ['macro-workspace', 'calendar'] as const,
  mentions: (q: string) => ['macro-workspace', 'mentions', q] as const,
  references: (kind: string, id: string) => ['macro-workspace', 'references', kind, id] as const,
};

function signalOpts(signal?: AbortSignal) {
  return signal ? { signal } : {};
}

export function fetchMacroChannels(signal?: AbortSignal) {
  return gtmV2Fetch<MacroChannelSummary[]>('/macro/channels', signalOpts(signal));
}

export function createMacroChannel(input: {
  name: string;
  kind?: 'channel' | 'dm' | undefined;
  topic?: string | undefined;
  member_emails?: string[] | undefined;
}) {
  return gtmV2Fetch<MacroChannel>('/macro/channels', {
    method: 'POST',
    body: input,
  });
}

export function fetchMacroChannelMessages(channelId: string, signal?: AbortSignal) {
  return gtmV2Fetch<MacroChannelMessagesResponse>(
    `/macro/channels/${encodeURIComponent(channelId)}/messages`,
    signalOpts(signal),
  );
}

export function postMacroMessage(
  channelId: string,
  input: {
    body: string;
    parent_id?: string | null | undefined;
    mentions?: MacroMention[] | undefined;
    attachments?: MacroAttachment[] | undefined;
  },
) {
  return gtmV2Fetch<PostMacroMessageResponse>(
    `/macro/channels/${encodeURIComponent(channelId)}/messages`,
    {
      method: 'POST',
      body: input,
    },
  );
}

export function reactMacroMessage(messageId: string, emoji: string) {
  return gtmV2Fetch<MacroChannelMessage>(
    `/macro/messages/${encodeURIComponent(messageId)}/react`,
    {
      method: 'POST',
      body: { emoji },
    },
  );
}

export function convertMessageToTask(
  messageId: string,
  input?: {
    title?: string | undefined;
    priority?: MacroTaskPriority | undefined;
    assignee_name?: string | undefined;
    assignee_email?: string | undefined;
    due_date?: string | null | undefined;
  },
) {
  return gtmV2Fetch<{ task: MacroTask; message: MacroChannelMessage }>(
    `/macro/messages/${encodeURIComponent(messageId)}/to-task`,
    {
      method: 'POST',
      body: input ?? {},
    },
  );
}

export function fetchMacroDocs(signal?: AbortSignal) {
  return gtmV2Fetch<MacroDoc[]>('/macro/docs', signalOpts(signal));
}

export function createMacroDoc(input: {
  title: string;
  folder?: string | undefined;
  tags?: string[] | undefined;
  content_md?: string | undefined;
  mentions?: MacroMention[] | undefined;
  pinned?: boolean | undefined;
}) {
  return gtmV2Fetch<MacroDoc>('/macro/docs', {
    method: 'POST',
    body: input,
  });
}

export function updateMacroDoc(
  id: string,
  input: {
    title?: string | undefined;
    folder?: string | undefined;
    tags?: string[] | undefined;
    content_md?: string | undefined;
    mentions?: MacroMention[] | undefined;
    pinned?: boolean | undefined;
  },
) {
  return gtmV2Fetch<MacroDoc>(`/macro/docs/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  });
}

export function deleteMacroDoc(id: string) {
  return gtmV2Fetch<{ deleted: boolean; id: string }>(
    `/macro/docs/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}

export function runMacroDocPrompt(
  id: string,
  input: { prompt: string; append?: boolean | undefined },
) {
  return gtmV2Fetch<RunDocPromptResponse>(`/macro/docs/${encodeURIComponent(id)}/prompt`, {
    method: 'POST',
    body: input,
  });
}

export function fetchMacroTasks(signal?: AbortSignal) {
  return gtmV2Fetch<MacroTask[]>('/macro/tasks', signalOpts(signal));
}

export function createMacroTask(input: {
  title: string;
  description?: string | undefined;
  status?: MacroTaskStatus | undefined;
  priority?: MacroTaskPriority | undefined;
  assignee_name?: string | undefined;
  assignee_email?: string | undefined;
  due_date?: string | null | undefined;
  scheduled_slot?: MacroTaskScheduledSlot | null | undefined;
  source_ref?: MacroTaskSourceRef | null | undefined;
  tags?: string[] | undefined;
  mentions?: MacroMention[] | undefined;
}) {
  return gtmV2Fetch<MacroTask>('/macro/tasks', {
    method: 'POST',
    body: input,
  });
}

export function updateMacroTask(
  id: string,
  input: {
    title?: string | undefined;
    description?: string | undefined;
    status?: MacroTaskStatus | undefined;
    priority?: MacroTaskPriority | undefined;
    assignee_name?: string | undefined;
    assignee_email?: string | undefined;
    due_date?: string | null | undefined;
    scheduled_slot?: MacroTaskScheduledSlot | null | undefined;
    tags?: string[] | undefined;
    mentions?: MacroMention[] | undefined;
  },
) {
  return gtmV2Fetch<MacroTask>(`/macro/tasks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  });
}

export function deleteMacroTask(id: string) {
  return gtmV2Fetch<{ deleted: boolean; id: string }>(
    `/macro/tasks/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}

export function fetchMacroCalendar(signal?: AbortSignal) {
  return gtmV2Fetch<MacroCalendarFeed>('/macro/calendar', signalOpts(signal));
}

export function searchMacroMentions(q: string, signal?: AbortSignal) {
  const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
  return gtmV2Fetch<MacroMention[]>(`/macro/mentions/search${qs}`, signalOpts(signal));
}

export function fetchMacroReferences(kind: string, id: string, signal?: AbortSignal) {
  const params = new URLSearchParams();
  if (kind) params.set('kind', kind);
  if (id) params.set('id', id);
  return gtmV2Fetch<MacroReferencesResponse>(
    `/macro/references?${params.toString()}`,
    signalOpts(signal),
  );
}

export function createMacroBooking(input: {
  pool_id?: string | null | undefined;
  attendee_email: string;
  attendee_name?: string | undefined;
  title?: string | undefined;
  start_time: string;
  end_time?: string | undefined;
  host_user_id?: string | undefined;
}) {
  return gtmV2Fetch<BookingRecord>('/scheduling/bookings', {
    method: 'POST',
    body: input,
  });
}

// ============================================================================
// React Query Hooks
// ============================================================================

export function useMacroChannels(enabled = true) {
  return useQuery({
    queryKey: macroKeys.channels(),
    queryFn: ({ signal }) => fetchMacroChannels(signal),
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}

export function useCreateMacroChannel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createMacroChannel,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: macroKeys.channels() });
    },
  });
}

export function useMacroChannelMessages(channelId: string | null, enabled = true) {
  return useQuery({
    queryKey: macroKeys.messages(channelId ?? ''),
    queryFn: ({ signal }) => fetchMacroChannelMessages(channelId ?? '', signal),
    enabled: enabled && Boolean(channelId),
    retry: false,
    staleTime: 10_000,
  });
}

export function usePostMacroMessage(channelId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      body: string;
      parent_id?: string | null | undefined;
      mentions?: MacroMention[] | undefined;
      attachments?: MacroAttachment[] | undefined;
    }) => postMacroMessage(channelId, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: macroKeys.messages(channelId) });
      void qc.invalidateQueries({ queryKey: macroKeys.channels() });
    },
  });
}

export function useReactMacroMessage(channelId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, emoji }: { messageId: string; emoji: string }) =>
      reactMacroMessage(messageId, emoji),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: macroKeys.messages(channelId) });
    },
  });
}

export function useConvertMessageToTask(channelId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      messageId,
      title,
      priority,
    }: {
      messageId: string;
      title?: string | undefined;
      priority?: MacroTaskPriority | undefined;
    }) => convertMessageToTask(messageId, { title, priority }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: macroKeys.messages(channelId) });
      void qc.invalidateQueries({ queryKey: macroKeys.tasks() });
      void qc.invalidateQueries({ queryKey: macroKeys.calendar() });
    },
  });
}

export function useMacroDocs(enabled = true) {
  return useQuery({
    queryKey: macroKeys.docs(),
    queryFn: ({ signal }) => fetchMacroDocs(signal),
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}

export function useCreateMacroDoc() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createMacroDoc,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: macroKeys.docs() });
    },
  });
}

export function useUpdateMacroDoc() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: Parameters<typeof updateMacroDoc>[1];
    }) => updateMacroDoc(id, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: macroKeys.docs() });
    },
  });
}

export function useDeleteMacroDoc() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: deleteMacroDoc,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: macroKeys.docs() });
    },
  });
}

export function useRunDocPrompt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      prompt,
      append = true,
    }: {
      id: string;
      prompt: string;
      append?: boolean;
    }) => runMacroDocPrompt(id, { prompt, append }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: macroKeys.docs() });
    },
  });
}

export function useMacroTasks(enabled = true) {
  return useQuery({
    queryKey: macroKeys.tasks(),
    queryFn: ({ signal }) => fetchMacroTasks(signal),
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}

export function useCreateMacroTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createMacroTask,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: macroKeys.tasks() });
      void qc.invalidateQueries({ queryKey: macroKeys.calendar() });
    },
  });
}

export function useUpdateMacroTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: Parameters<typeof updateMacroTask>[1];
    }) => updateMacroTask(id, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: macroKeys.tasks() });
      void qc.invalidateQueries({ queryKey: macroKeys.calendar() });
    },
  });
}

export function useDeleteMacroTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: deleteMacroTask,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: macroKeys.tasks() });
      void qc.invalidateQueries({ queryKey: macroKeys.calendar() });
    },
  });
}

export function useMacroCalendar(enabled = true) {
  return useQuery({
    queryKey: macroKeys.calendar(),
    queryFn: ({ signal }) => fetchMacroCalendar(signal),
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}

export function useCreateMacroBooking() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createMacroBooking,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: macroKeys.calendar() });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'scheduling'] });
    },
  });
}

export function useMacroMentionSearch(q: string, enabled = true) {
  return useQuery({
    queryKey: macroKeys.mentions(q),
    queryFn: ({ signal }) => searchMacroMentions(q, signal),
    enabled,
    retry: false,
    staleTime: 10_000,
  });
}

export function useMacroReferences(kind: string, id: string, enabled = true) {
  return useQuery({
    queryKey: macroKeys.references(kind, id),
    queryFn: ({ signal }) => fetchMacroReferences(kind, id, signal),
    enabled: enabled && Boolean(id),
    retry: false,
    staleTime: 15_000,
  });
}
