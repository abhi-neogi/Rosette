// Options: parts of the app on for everyone unless an admin turns one off for the whole site, or a person for
// themselves (server: api/options). In use only when both leave it on.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from './client';

export type OptionKey = 'home_messages';
export interface Option {
  name: string;
  about: string;
  /** left on by the admin, for everyone */
  site: boolean;
  /** left on by this person */
  mine: boolean;
  /** both */
  on: boolean;
}
export type Options = Record<OptionKey, Option>;

const put = (path: string, body: Partial<Record<OptionKey, boolean>>) =>
  api<Options>(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const useOptions = () => useQuery({ queryKey: ['options'], queryFn: () => api<Options>('/api/options') });

/** Set options for me (`site` false) or, as an admin, for everyone. */
export function useSetOption(site = false) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<Record<OptionKey, boolean>>) => put(site ? '/api/admin/options' : '/api/options', body),
    onSuccess: (o) => qc.setQueryData(['options'], o),
  });
}
