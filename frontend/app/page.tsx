"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Navbar from "../components/Navbar";
import { getRecentFailures, getServices } from "@/services/api";
import { DeploymentSummary } from "@/types/rca";
import { Service } from "@/types/service";
import RiskBadge from "@/components/RiskBadge";
import { getBadge, getHealthBadge } from "@/utils/badge";

function timeAgo(date: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 60000));
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / 1440)} days ago`;
}

export default function Dashboard() {
  const [services, setServices] = useState<Service[] | null>(null);
  const [failures, setFailures] = useState<DeploymentSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  async function loadData() {
    // Independent requests: one failing must not hide the other's data
    const [serviceResult, failureResult] = await Promise.allSettled([
      getServices(),
      getRecentFailures(),
    ]);
    const errors: string[] = [];

    if (serviceResult.status === "fulfilled") {
      setServices(serviceResult.value);
    } else {
      errors.push("Failed to load services");
    }

    if (failureResult.status === "fulfilled") {
      setFailures(failureResult.value);
    } else {
      errors.push("Failed to load deployments");
    }

    setError(errors.length ? errors.join(". ") : null);
    setLoading(false);
  }

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 30000);
    return () => clearInterval(interval);
  }, []);

  if (loading) {
    return <p>Loading...</p>;
  }

  return (
    <>
      <Navbar />

      <div className="p-6">
        <h1 className="text-3xl font-bold mb-5">CI-CD Sentinel Dashboard</h1>

        {error && <p style={{ color: "var(--red)" }}>Error: {error}</p>}

        {/* null means not loaded yet; an empty grid shows a "no services" message */}
        {services && <div className="grid md:grid-cols-3 gap-4">
          {services.map((service) => {
            const deployment = service.latestDeployment;

            return (
              <div
                key={service.id}
                className="border rounded p-4 shadow"
                style={{ cursor: "pointer" }}
                onClick={() => router.push(`/services/${service.id}`)}
              >
                <h2 className="font-bold text-lg">{service.name}</h2>
                <p>{service.repoUrl}</p>
                <p className="mt-2">
                  Status: {getHealthBadge(service.latestHealth?.status)}
                </p>
                {service.interventionDeploymentId && (
                  <p style={{ color: "var(--red)" }}>
                    ⚠️ Needs manual intervention: no safe deployment to roll back to
                  </p>
                )}
                <p>
                  Last Deployment:{" "}
                  {deployment
                    ? `${getBadge(deployment.conclusion, deployment.status)} on ${deployment.branch}, ${timeAgo(deployment.startedAt)}`
                    : "No Deployments"}
                </p>
                {deployment && <p>Risk: <RiskBadge deployment={deployment} /></p>}
              </div>
            );
          })}
        </div>}

        <h2 className="font-bold text-lg mt-2">Recent Failures</h2>
        {failures === null ? (
          <p>Recent failures are unavailable.</p>
        ) : failures.length === 0 ? (
          <p>No recent failures.</p>
        ) : (
          <ul style={{ paddingLeft: 24 }}>
            {failures.map((failure) => (
              <li key={failure.id}>
                <Link href={`/deployments/${failure.id}`}>
                  {services?.find((s) => s.id === failure.serviceId)?.name ?? "Unknown service"} on{" "}
                  {failure.branch}, {timeAgo(failure.startedAt)} (
                  {getBadge(failure.conclusion, failure.status)})
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}