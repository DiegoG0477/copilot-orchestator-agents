import {AsyncLocalStorage} from 'node:async_hooks';
export interface LaunchContext {workspace?:string;taskId?:string;operation:string;profile?:string;variant?:string;sourceSessionId?:string}
export const launchContext=new AsyncLocalStorage<LaunchContext>();
