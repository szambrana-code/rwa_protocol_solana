// ============================================
// Simple Structured Logging Helper for Grafana
// Generic methods with flexible context - works for any Heroku app
// ============================================

interface LogContext {
    [key: string]: any;
  }
  
  interface LoggerConfig {
    app?: string;
    environment?: string;
  }
  
  /**
   * Simple structured logger - use generic methods and pass context
   * The app name (from Heroku) already identifies which app the log comes from
   */
  class StructuredLogger {
    private app: string;
    private environment: string;
  
    constructor(config?: LoggerConfig) {
      this.app =
        config?.app ||
        process.env.APP_NAME ||
        "unknown";
      this.environment =
        config?.environment ||
        process.env.NODE_ENV ||
        process.env.ENVIRONMENT ||
        "unknown";
    }
    /**
     * Get base log object with common fields (app, environment, timestamp)
     */
    private getBaseLog(): Record<string, any> {
      return {
        app: this.app,
        environment: this.environment,
        timestamp: new Date().toISOString(),
      };
    }
  
    info(message: string, context?: LogContext) {
      console.log(
        JSON.stringify({
          ...this.getBaseLog(),
          level: "info",
          message,
          ...context,
        })
      );
    }
  
    error(message: string, error?: Error | any, context?: LogContext) {
      console.error(
        JSON.stringify({
          ...this.getBaseLog(),
          level: "error",
          message,
          error: error?.message || String(error),
          stack: error?.stack,
          ...context,
        })
      );
    }
  
    warn(message: string, context?: LogContext) {
      console.warn(
        JSON.stringify({
          ...this.getBaseLog(),
          level: "warn",
          message,
          ...context,
        })
      );
    }
  
    debug(message: string, context?: LogContext) {
      console.log(
        JSON.stringify({
          ...this.getBaseLog(),
          level: "debug",
          message,
          ...context,
        })
      );
    }
  }
  
  // Export singleton instance (auto-detects from env vars)
  export const logger = new StructuredLogger();
  
  // Also export class for custom instances
  export { StructuredLogger };