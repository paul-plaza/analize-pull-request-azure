import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { catchError, switchMap, map } from 'rxjs/operators';

@Injectable({
  providedIn: 'root'
})
export class AzureDevopsService {

  constructor(private http: HttpClient) { }

  private getHeaders(pat: string): HttpHeaders {
    return new HttpHeaders({
      'Authorization': 'Basic ' + btoa(':' + pat)
    });
  }

  private readonly apiVersion = '7.2-preview';

  getPullRequestInfo(organization: string, project: string, prId: number, pat: string): Observable<any> {
    const headers = this.getHeaders(pat);
    const prUrl = `https://dev.azure.com/${organization}/${project}/_apis/git/pullrequests/${prId}?api-version=${this.apiVersion}`;
    
    return this.http.get<any>(prUrl, { headers }).pipe(
      catchError(err => {
        console.error('Error fetching pull request data:', err);
        return of({ error: 'Could not fetch Pull Request data. Check Organization, Project, PR ID, and PAT.' });
      })
    );
  }

  getPullRequestThreads(organization: string, project: string, repositoryId: string, prId: number, pat: string): Observable<any> {
    const headers = this.getHeaders(pat);
    const threadsUrl = `https://dev.azure.com/${organization}/${project}/_apis/git/repositories/${repositoryId}/pullRequests/${prId}/threads?api-version=${this.apiVersion}`;
    return this.http.get(threadsUrl, { headers }).pipe(
      catchError(err => {
        console.error('Error fetching pull request threads:', err);
        return of({ error: 'Could not fetch Pull Request threads.' });
      })
    );
  }

  getPullRequestChanges(organization: string, project: string, repositoryId: string, prId: number, pat: string): Observable<{ changeEntries: any[]; iterationId: number | null }> {
    const headers = this.getHeaders(pat);
    const iterationsUrl = `https://dev.azure.com/${organization}/${project}/_apis/git/repositories/${repositoryId}/pullRequests/${prId}/iterations?api-version=${this.apiVersion}`;

    return this.http.get<any>(iterationsUrl, { headers }).pipe(
      switchMap((response: any) => {
        // Guard against error payloads or missing arrays
        if (!response || response.error || !Array.isArray(response.value)) {
          return of({ changeEntries: [], iterationId: null });
        }

        if (response.value.length > 0) {
          const latestIteration = response.value[response.value.length - 1];
          const iterationId = latestIteration?.id ?? null;
          const changesUrl =
            latestIteration?._links?.changes?.href ||
            `https://dev.azure.com/${organization}/${project}/_apis/git/repositories/${repositoryId}/pullRequests/${prId}/iterations/${latestIteration.id}/changes?api-version=${this.apiVersion}`;

          if (changesUrl) {
            return this.http.get(changesUrl, { headers }).pipe(
              map((result: any) => ({
                changeEntries: result?.changeEntries || result?.changes || [],
                iterationId,
              })),
              catchError(err => {
                console.error('Error fetching changes for iteration:', err);
                return of({ changeEntries: [], iterationId });
              })
            );
          }
        }
        return of({ changeEntries: [], iterationId: null });
      }),
      catchError(err => {
        console.error('Error fetching pull request iterations:', err);
        return of({ changeEntries: [], iterationId: null, error: 'Could not fetch Pull Request changes.' });
      })
    );
  }

  getCommitDiffs(organization: string, project: string, repositoryId: string, baseCommit: string, targetCommit: string, pat: string): Observable<any> {
    const headers = this.getHeaders(pat);
    const params = new HttpParams()
      .set('baseVersion', baseCommit)
      .set('baseVersionType', 'commit')
      .set('targetVersion', targetCommit)
      .set('targetVersionType', 'commit')
      .set('api-version', this.apiVersion);

    const diffsUrl = `https://dev.azure.com/${organization}/${project}/_apis/git/repositories/${repositoryId}/diffs/commits`;
    
    return this.http.get(diffsUrl, { headers, params }).pipe(
      catchError(err => {
        console.error('Error fetching commit diffs:', err);
        return of({ error: 'Could not fetch commit diffs.' });
      })
    );
  }

  getPullRequestFileDiffs(organization: string, project: string, repositoryId: string, prId: number, iterationId: number, pat: string): Observable<any> {
    const headers = this.getHeaders(pat);
    // Per docs: https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-iteration-file#get
    // Repo-scoped filediffs endpoint (preview).
    const url = `https://dev.azure.com/${organization}/${project}/_apis/git/repositories/${repositoryId}/pullRequests/${prId}/iterations/${iterationId}/fileDiffs?api-version=7.1-preview.1`;
    return this.http.get(url, { headers }).pipe(
      catchError(err => {
        console.error('Error fetching file diffs:', err);
        return of({ value: [] });
      })
    );
  }
}
