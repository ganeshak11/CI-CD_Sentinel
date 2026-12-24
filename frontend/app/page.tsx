"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Navbar from "../components/Navbar";
import { getDeployments, getServices } from "@/services/api";
import { DeploymentSummary } from "@/types/rca";
import { Service } from "@/types/service";
import { getBadge } from "@/utils/badge";

function timeAgo(date: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 60000));
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / 1440)} days ago`;
}

export default function Dashboard() {
  const [services, setServices] = useState<Service[]>([]);
  const [failures, setFailures] = useState<DeploymentSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  async function loadData() {
    try {
      const [serviceData, deploymentData] = await Promise.all([getServices(), getDeployments()]);
      const deployments: DeploymentSummary[] = deploymentData;
      setServices(serviceData);
      // The API returns newest first
      setFailures(deployments.filter((d) => d.conclusion === "failure").slice(0, 5));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard");
    } finally {
      setLoading(false);
    }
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

        <div className="grid md:grid-cols-3 gap-4">
          {services.map((service) => {
            const healthStatus = service.latestHealth?.status;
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
                  Status:{" "}
                  {healthStatus
                    ? healthStatus === "healthy"
                      ? "🟢 Healthy"
                      : "🔴 Down"
                    : "⚪ Unknown"}
                </p>
                <p>
                  Last Deployment:{" "}
                  {deployment
                    ? `${getBadge(deployment.conclusion, deployment.status)} on ${deployment.branch}, ${timeAgo(deployment.startedAt)}`
                    : "No Deployments"}
                </p>
              </div>
            );
          })}
        </div>

        <h2 className="font-bold text-lg mt-2">Recent Failures</h2>
        {failures.length === 0 ? (
          <p>No recent failures.</p>
        ) : (
          <ul style={{ paddingLeft: 24 }}>
            {failures.map((failure) => (
              <li key={failure.id}>
                <Link href={`/deployments/${failure.id}`}>
                  {services.find((s) => s.id === failure.serviceId)?.name ?? "Unknown service"} on{" "}
                  {failure.branch}, {timeAgo(failure.startedAt)}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}