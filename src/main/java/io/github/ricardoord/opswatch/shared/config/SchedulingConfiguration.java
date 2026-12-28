package io.github.ricardoord.opswatch.shared.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/**
 * Turns on {@code @Scheduled} for the background jobs of every module. With virtual threads enabled, each run of a
 * {@code cron} or {@code fixedRate} job gets its own thread, so no scheduler pool needs sizing (application.yml). Every
 * {@code fixedDelay} job, instead, shares one thread with all the others, the dispatcher of the engine among them: one
 * that may take long must not be a {@code fixedDelay} ({@code SuspendedMonitorsJob}).
 */
@Configuration(proxyBeanMethods = false)
@EnableScheduling
public class SchedulingConfiguration {}
