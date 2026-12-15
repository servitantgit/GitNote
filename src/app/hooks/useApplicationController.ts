import { useEffect } from 'react';
import {
  initializeApplicationWorkspace,
  type ApplicationStartupDependencies,
  type ApplicationStartupResult,
  type ApplicationWorkspaceCommands,
} from '../controllers/application-startup';

export interface ApplicationControllerOptions {
  commands: ApplicationWorkspaceCommands;
  startup: ApplicationStartupDependencies;
  onStartupPreferencesLoaded(preferences: ApplicationStartupResult['preferences']): void;
  onStartupLoaded(result: ApplicationStartupResult): void;
  onStartupError(error: unknown): void;
  onStartupComplete(): void;
}

/** Coordinates application startup while keeping hydration logic outside the rendering component. */
export function useApplicationController({
  commands,
  startup,
  onStartupPreferencesLoaded,
  onStartupLoaded,
  onStartupError,
  onStartupComplete,
}: ApplicationControllerOptions): void {
  useEffect(() => {
    let cancelled = false;
    void initializeApplicationWorkspace(commands, startup, {
      isCancelled: () => cancelled,
      onPreferencesLoaded: onStartupPreferencesLoaded,
      onWorkspaceLoaded: onStartupLoaded,
    })
      .then(result => {
        if (cancelled || !result) return;
        onStartupComplete();
      })
      .catch(error => {
        if (cancelled) return;
        onStartupError(error);
      });
    return () => {
      cancelled = true;
    };
  }, [commands, startup, onStartupComplete, onStartupError, onStartupLoaded, onStartupPreferencesLoaded]);
}
