/// <reference types="vite/client" />
import type { HrApi } from '../../shared/types';

declare global {
  interface Window {
    hrApi: HrApi;
  }
}

export {};
