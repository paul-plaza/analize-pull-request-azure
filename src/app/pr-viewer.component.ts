import { Component, computed, signal, type ResourceLoaderParams } from '@angular/core';

import { FormsModule } from '@angular/forms';
import { AzureDevopsService } from './azure-devops.service';
import { forkJoin, of, throwError } from 'rxjs';
import { switchMap, map } from 'rxjs/operators';
import { rxResource } from '@angular/core/rxjs-interop';
import { environment } from '../environments/environment';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatTableModule } from '@angular/material/table';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatChipsModule } from '@angular/material/chips';
import { MatCheckboxModule } from '@angular/material/checkbox';

interface PrComment {
  file: string;
  content: string;
  author: string;
  uniqueName: string;
  status: string;
  closingComment: string;
}

interface FileChanges {
  added: number;
  modified: number;
  deleted: number;
}

interface FileEntry {
  name: string;
  path: string;
  addedLines: number;
  deletedLines: number;
}

interface FileRow extends FileEntry {
  comment?: string;
  author?: string;
  uniqueName?: string;
  status?: string;
  closingComment?: string;
}

interface LineChangeTotals {
  added: number;
  deleted: number;
}

interface PrViewModel {
  prDetails: any;
  comments: PrComment[];
  fileRows: FileRow[];
  creatorUniqueName: string;
  approvers: { name: string; uniqueName: string }[];
  fileStats: FileChanges;
  lineChanges: Record<string, LineChangeTotals>;
  allFiles: FileEntry[];
}

interface RequestParams {
  organization: string;
  project: string;
  prId: number;
  pat: string;
  rfc: string;
}

@Component({
  selector: 'app-pr-viewer',
  standalone: true,
  imports: [
    FormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatCardModule,
    MatTableModule,
    MatProgressSpinnerModule,
    MatChipsModule,
    MatCheckboxModule
],
  templateUrl: './pr-viewer.component.html',
  styleUrls: ['./pr-viewer.component.css'],
})
export class PrViewerComponent {
  organization = signal(environment.organization);
  project = signal(environment.project);
  pat = signal(environment.pat);
  prId = signal<number | null>(null);
  rfc = signal('');
  formError = signal<string | null>(null);
  private query = signal<RequestParams | null>(null);
  checklist = ['Pruebas unitarias', 'Revisión de seguridad', 'Archivo SonarQube'];

  readonly prResource = rxResource<PrViewModel | null, RequestParams | null>({
    params: () => this.query(),
    stream: ({ params }: ResourceLoaderParams<RequestParams | null>) => {
      if (!params) {
        return of(null);
      }

      const { organization, project, prId, pat } = params;
      return this.azureDevopsService
        .getPullRequestInfo(organization, project, prId, pat)
        .pipe(
          switchMap((prData: any) => {
            if (prData.error) {
              return throwError(() => new Error(prData.error));
            }

            const repoId = prData.repository?.id;
            if (!repoId) {
              return throwError(() => new Error('No se pudo obtener el repositorio del PR.'));
            }

            const baseCommit =
              prData.lastMergeTargetCommit?.commitId || prData.lastMergeSourceCommit?.commitId;
            const targetCommit =
              prData.lastMergeSourceCommit?.commitId || prData.lastMergeCommit?.commitId;

            const diffs$ =
              baseCommit && targetCommit
                ? this.azureDevopsService.getCommitDiffs(
                    organization,
                    project,
                    repoId,
                    baseCommit,
                    targetCommit,
                    pat
                  )
                : of({ changes: [] });

            const threads$ = this.azureDevopsService.getPullRequestThreads(
              organization,
              project,
              repoId,
              prId,
              pat
            );

            const changes$ = this.azureDevopsService.getPullRequestChanges(
              organization,
              project,
              repoId,
              prId,
              pat
            );

            return forkJoin({
              threads: threads$,
              changes: changes$,
              diffs: diffs$,
            }).pipe(
              map(({ threads, changes, diffs }) =>
                this.mapToViewModel(prData, threads, changes, diffs)
              )
            );
          })
        );
    },
  });

  vm = computed(() => this.prResource.value());
  hasError = computed(() => this.formError() || this.prResource.error()?.message);
  isLoading = computed(() => this.prResource.isLoading());

  constructor(private azureDevopsService: AzureDevopsService) {}

  submit(): void {
    const org = this.organization().trim();
    const proj = this.project().trim();
    const pat = this.pat().trim();
    const prIdNum = Number(this.prId());

    if (!org || !proj || Number.isNaN(prIdNum) || prIdNum <= 0) {
      this.formError.set('Configura organización/proyecto y un PR válido.');
      return;
    }

    if (!pat) {
      this.formError.set('Configura el PAT en environment.ts');
      return;
    }

    this.formError.set(null);
    this.query.set({
      organization: org,
      project: proj,
      pat,
      prId: prIdNum,
      rfc: this.rfc().trim(),
    });
  }

  private mapToViewModel(
    prData: any,
    threads: any,
    changes: any,
    diffs: any
  ): PrViewModel {
    const comments: PrComment[] = [];
    const changeEntries = changes?.changeEntries || changes?.changes || [];
    const combinedChanges = changeEntries.length > 0 ? changeEntries : diffs?.changes || [];
    const fileStats: FileChanges = { added: 0, modified: 0, deleted: 0 };
    const allFiles: FileEntry[] = [];
    const fileRows: FileRow[] = [];

    if (threads?.value?.length) {
      const threadComments = threads.value
        .filter(
          (thread: any) =>
            thread.comments &&
            thread.comments.some((c: any) => !c.isDeleted && !!c.content && c.commentType !== 'system')
        )
        .flatMap((thread: any) => {
          const nonSystem = thread.comments.filter(
            (comment: any) => !comment.isDeleted && !!comment.content && comment.commentType !== 'system'
          );
          const closingComment =
            thread.status && String(thread.status).toLowerCase() !== 'active'
              ? (nonSystem[nonSystem.length - 1]?.content ?? '')
              : '';
          const status = thread.status || 'active';

          return nonSystem.map((comment: any) => ({
            file: thread.threadContext?.filePath || 'General',
            content: comment.content,
            author: comment.author?.displayName || 'Desconocido',
            uniqueName: comment.author?.uniqueName || '',
            status,
            closingComment,
          }));
        });
      comments.push(...threadComments);
    }

    combinedChanges.forEach((entry: any) => {
      const type = String(entry.changeType || '').toLowerCase();
      if (type === 'add') fileStats.added += 1;
      if (type === 'edit') fileStats.modified += 1;
      if (type === 'delete') fileStats.deleted += 1;

      const isFolder = entry.item?.isFolder === true;
      const path = entry.item?.path || entry.path;
      if (isFolder || !path) return;

      const parts = path.split('/');
      const counts = entry.changeCounts || entry.changeCount || {};

      const fileEntry: FileEntry = {
        name: parts.pop() || path,
        path,
        addedLines:
          this.normalizeNumber(
            counts.Add ??
              counts.add ??
              counts.added ??
              counts.Edit ??
              counts.edit ??
              counts.modified
          ) || 0,
        deletedLines: this.normalizeNumber(counts.Delete ?? counts.delete ?? counts.deleted),
      };
      allFiles.push(fileEntry);
    });

    // Build unified rows combining files and comments
    const byPath = new Map<string, FileEntry>();
    allFiles.forEach((f) => byPath.set(f.path, f));

    comments.forEach((c) => {
      const base = byPath.get(c.file);
      fileRows.push({
        name: base?.name || c.file.split('/').pop() || c.file,
        path: base?.path || c.file,
        addedLines: base?.addedLines ?? 0,
        deletedLines: base?.deletedLines ?? 0,
        comment: c.content,
        author: c.author,
        uniqueName: c.uniqueName,
        status: c.status,
        closingComment: c.closingComment,
      });
    });

    byPath.forEach((file) => {
      const exists = fileRows.some((r) => r.path === file.path);
      if (!exists) {
        fileRows.push({ ...file });
      }
    });

    const lineChanges = this.aggregateLineChanges(diffs);

    const approvers =
      prData?.reviewers
        ?.filter((r: any) => typeof r.vote === 'number' && r.vote > 0)
        .map((r: any) => ({
          name: r.displayName || r.uniqueName || 'Aprobador',
          uniqueName: r.uniqueName || '',
        })) || [];

    return {
      prDetails: prData,
      comments,
      fileRows,
      creatorUniqueName: prData?.createdBy?.uniqueName || '',
      approvers,
      fileStats,
      lineChanges,
      allFiles,
    };
  }

  private aggregateLineChanges(diffs: any): Record<string, LineChangeTotals> {
    const changes = (diffs && (diffs.changes || diffs.value || diffs.changeEntries)) || [];
    const totals: Record<string, LineChangeTotals> = {};

    changes.forEach((change: any) => {
      const path = change.item?.path || change.path || change.targetPath;
      if (!path || change.item?.isFolder) return;

      const ext = this.extractExtension(path);
      const counts = change.changeCounts || change.changeCount || {};
      const added =
        this.normalizeNumber(
          counts.Add ?? counts.add ?? counts.added ?? counts.Edit ?? counts.edit ?? counts.modified
        ) || 0;
      const deleted = this.normalizeNumber(counts.Delete ?? counts.delete ?? counts.deleted);
      if (!added && !deleted) return;

      if (!totals[ext]) totals[ext] = { added: 0, deleted: 0 };
      totals[ext].added += added;
      totals[ext].deleted += deleted;
    });

    return totals;
  }

  private extractExtension(path: string): string {
    const segments = path.split('/');
    const fileName = segments.pop() || '';
    const ext = fileName.includes('.') ? fileName.split('.').pop() : '';
    return ext ? `.${ext}` : 'sin extensión';
  }

  private normalizeNumber(value: any): number {
    return typeof value === 'number' && !isNaN(value) ? value : 0;
  }
}
