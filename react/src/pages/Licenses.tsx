import { Link } from 'react-router';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { fetchOrgLicenses } from '../api/license/licenseService';
import { useAsyncData } from '../hooks/useAsyncData';
import { Alert, AlertDescription, AlertTitle } from '../components/ui/alert';
import { Skeleton } from '../components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';

const SKELETON_ROWS = 5;

/**
 * The org's license capacity, in full.
 *
 * The assistant answers the same question conversationally, but a panel that
 * narrow is a poor home for a four-column table, so the suggestion for it opens
 * this page instead.
 */
export default function Licenses() {
  const { data, loading, error } = useAsyncData(fetchOrgLicenses, []);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <Link
        to="/"
        className="inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Back to home
      </Link>

      <h1 className="mt-4 font-serif text-3xl font-bold tracking-tight">
        Org licenses
      </h1>
      <p className="mt-2 max-w-prose text-sm text-muted-foreground">
        Total, assigned, and remaining seats for each active Salesforce user
        license in this org.
      </p>

      <div className="mt-8">
        {loading && <LoadingTable />}

        {error && (
          <Alert variant="destructive" role="alert">
            <AlertCircle />
            <AlertTitle>Couldn't load licenses</AlertTitle>
            <AlertDescription>
              Something went wrong while reading license capacity. Try again
              later, or contact your Salesforce administrator.
            </AlertDescription>
          </Alert>
        )}

        {!loading && !error && data?.length === 0 && (
          <p className="py-12 text-center text-sm text-muted-foreground">
            No active user licenses were found.
          </p>
        )}

        {!loading && !error && data && data.length > 0 && (
          <>
            <p className="mb-3 text-sm text-muted-foreground">
              {data.length} license {data.length === 1 ? 'type' : 'types'}
            </p>
            <div className="overflow-hidden rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>License type</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Used</TableHead>
                    <TableHead className="text-right">Remaining</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.map(license => (
                    <TableRow key={license.name}>
                      <TableCell className="font-medium">
                        {license.name}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {license.total.toLocaleString()}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {license.used.toLocaleString()}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {license.remaining.toLocaleString()}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {/*
              Salesforce reports UsedLicenses as 0 for login-based Experience
              Cloud licenses, so the row can understate real usage.
            */}
            <p className="mt-4 text-xs text-muted-foreground">
              Seats are counted per license type and aren't comparable across
              rows. Login-based Experience Cloud licenses report usage monthly
              rather than per seat, so their used count can read as zero.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function LoadingTable() {
  return (
    <div role="status" aria-label="Loading licenses" className="space-y-3">
      <Skeleton className="h-4 w-28" />
      <div className="divide-y rounded-xl border">
        {Array.from({ length: SKELETON_ROWS }, (_, index) => (
          <div key={index} className="flex items-center justify-between p-4">
            <Skeleton className="h-4 w-48" />
            <div className="flex gap-8">
              <Skeleton className="h-4 w-10" />
              <Skeleton className="h-4 w-10" />
              <Skeleton className="h-4 w-10" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
