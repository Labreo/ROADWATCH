import * as Crypto from 'expo-crypto';
import { FunctionsHttpError } from '@supabase/supabase-js';

import { supabase } from './supabase';
import type { PhotoAnalysis } from './types';

export class ApiError extends Error {}

const OFFLINE = 'Can’t reach ROADWATCH. Check your connection and try again.';

function friendly(message: string | undefined) {
  if (!message || /network|fetch|timed? ?out/i.test(message)) return OFFLINE;
  return message;
}

/** Calls a database function (see supabase/migrations) and returns its result. */
export async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new ApiError(friendly(error.message));
  return data as T;
}

/**
 * A flagged Mapillary photo, served through the street-photo Edge Function,
 * which redirects to Mapillary's own (expiring) image URL. Nothing is copied.
 */
export function streetPhotoUrl(imageId: string, size: 1024 | 2048 = 1024) {
  return `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/street-photo?id=${encodeURIComponent(imageId)}&size=${size}`;
}

/** The photo on Mapillary itself, where the photographer is credited. */
export const mapillaryPage = (imageId: string) => `https://www.mapillary.com/app/?pKey=${encodeURIComponent(imageId)}`;

export function photoUrl(path: string | null | undefined) {
  return path ? supabase.storage.from('report-photos').getPublicUrl(path).data.publicUrl : null;
}

/** Uploads a photo from the camera or library; returns its storage path. */
export async function uploadPhoto(uri: string, mime = 'image/jpeg'): Promise<string> {
  const ext = mime === 'image/png' ? 'png' : mime === 'image/heic' ? 'heic' : mime === 'image/webp' ? 'webp' : 'jpg';
  const month = new Date().toISOString().slice(0, 7);
  const path = `${month}/${Crypto.randomUUID().replace(/-/g, '')}.${ext}`;
  let body: ArrayBuffer;
  try {
    body = await (await fetch(uri)).arrayBuffer();
  } catch {
    throw new ApiError('Couldn’t read that photo. Try another one.');
  }
  const { error } = await supabase.storage.from('report-photos').upload(path, body, { contentType: mime, upsert: false });
  if (error) throw new ApiError(friendly(error.message));
  return path;
}

/** Uploads a voice note (m4a from expo-audio); returns its storage path. */
export async function uploadAudio(uri: string): Promise<string> {
  const month = new Date().toISOString().slice(0, 7);
  const path = `${month}/${Crypto.randomUUID().replace(/-/g, '')}.m4a`;
  let body: ArrayBuffer;
  try {
    body = await (await fetch(uri)).arrayBuffer();
  } catch {
    throw new ApiError('Couldn’t read the voice note. Try recording again.');
  }
  const { error } = await supabase.storage.from('report-photos').upload(path, body, { contentType: 'audio/mp4', upsert: false });
  if (error) throw new ApiError(friendly(error.message));
  return path;
}

/** Calls an Edge Function and turns its JSON error into a readable message. */
export async function invoke<T>(fn: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    let message: string | undefined;
    if (error instanceof FunctionsHttpError) {
      try {
        message = (await error.context.json()).error;
      } catch {
        /* keep the generic message */
      }
    }
    throw new ApiError(message ?? friendly(error.message));
  }
  return data as T;
}

/** Asks the AI photo check (Edge Function analyze-photo) what the photo shows, and what the voice note says. */
export async function checkPhoto(path: string, audioPath?: string | null): Promise<PhotoAnalysis> {
  return invoke<PhotoAnalysis>('analyze-photo', audioPath ? { photo_path: path, audio_path: audioPath } : { photo_path: path });
}
