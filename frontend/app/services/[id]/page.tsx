"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Navbar from "@/components/Navbar";
import { getServices } from "@/services/api";
import { Service } from "@/types/service";

export default function ServicePage() {
  const { id } = useParams<{ id: string }>();
  const [service, setService] = useState<Service | null>(null);
  const [message, setMessage] = useState("Loading...");

  useEffect(() => {
    async function load() {
      try {
        const services: Service[] = await getServices();
        const found = services.find((s) => s.id === id);
        setService(found ?? null);
        setMessage(found ? "" : "Service not found.");
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "Failed to load service");
      }
    }

    load();
  }, [id]);

  return (
    <>
      <Navbar />

      <div className="p-6">
        {message && <p>{message}</p>}

        {service && (
          <div className="border rounded p-4 shadow">
            <h1 className="text-2xl font-bold mb-4">{service.name}</h1>
            <p>Repository: {service.repoUrl}</p>
            <p>Environment: {service.environment}</p>
          </div>
        )}
      </div>
    </>
  );
}