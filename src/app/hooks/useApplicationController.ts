import { useEffect, useMemo } from 'react';
import {
  createApplicationLogoutController,
  type ApplicationLogoutControllerDependencies,
} from '../controllers/application-logout-controller';
import {
  initializeApplicationWorkspace,
  type ApplicationStartupDependencies,
  type ApplicationStartupResult,
} from '../controllers/application-startup';
import {
  createApplicationRepositoryController,
  type ApplicationRepositoryCommands,
  type ApplicationRepositoryController,
  type ApplicationRepositoryControllerDependencies,
} from '../controllers/application-repository-controller';

export interface ApplicationControllerOptions {
  commands: ApplicationRepositoryCommands;
  startup: ApplicationStartupDependencies;
  repository: Omit<ApplicationRepositoryControllerDependencies, 'commands'>;
  logout: ApplicationLogoutControllerDependencies;
  logout: ApplicationLogoutControllerDependencies;
  onStartupPreferencesLoaded(preferences: ApplicationStartupResult['preferences']): void;
  onStartupLoaded(result: ApplicationStartupResult): void;
  onStartupError(error: unknown): void;
  onStartupComplete(): void;
}

/** Coordinates startup and repository use cases outside the rendering component. */
export function useApplicationController({
  commands,
  startup,
  repository,
  logout,
  onStartupPreferencesLoaded,
  onStartupLoaded,
  onStartupError,
  onStartupComplete,
}: ApplicationControllerOptions): ApplicationRepositoryController & { logout(): Promise<void> } {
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

  const repositoryController = useMemo(
    () => createApplicationRepositoryController({ commands, ...repository }),
    [commands, repository],
  );
  const logoutController = useMemo(
    () => createApplicationLogoutController(logout),
    [logout],
  );

  return useMemo(
    () => ({ ...repositoryController, logout: logoutController.logout }),
    [repositoryController, logoutController],
  );
}
