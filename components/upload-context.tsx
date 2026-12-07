'use client';
import { createContext, useContext } from 'react';
export type UploadStatus = { active: number; admitting: boolean };
export const UploadContext = createContext<{
  register: (tripId: string, target: HTMLElement) => () => void;
} | null>(null);
export function useUploadHost() {
  const context = useContext(UploadContext);
  if (!context) throw Error('Upload provider missing');
  return context;
}
