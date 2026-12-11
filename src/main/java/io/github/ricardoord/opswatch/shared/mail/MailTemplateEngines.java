package io.github.ricardoord.opswatch.shared.mail;

import java.util.Set;
import org.thymeleaf.TemplateEngine;
import org.thymeleaf.templatemode.TemplateMode;
import org.thymeleaf.templateresolver.ClassLoaderTemplateResolver;

/**
 * The Thymeleaf engine of a module's email templates: Thymeleaf core with an engine of its own, no starter, no
 * {@code ViewResolver}, nothing of the web layer. The templates are {@code <name>.html} (mode HTML) and
 * {@code <name>.txt} (mode TEXT) in one folder of the classpath. Write every value with {@code th:text}, which escapes
 * it: what a user typed never reaches the HTML as markup (T-34).
 */
public final class MailTemplateEngines {

    private MailTemplateEngines() {}

    /**
     * @param location the folder of the templates with its closing slash, such as {@code notification/email/}
     */
    public static TemplateEngine forLocation(String location) {
        TemplateEngine engine = new TemplateEngine();
        engine.addTemplateResolver(resolver(location, TemplateMode.HTML, ".html", 1));
        engine.addTemplateResolver(resolver(location, TemplateMode.TEXT, ".txt", 2));
        return engine;
    }

    private static ClassLoaderTemplateResolver resolver(String location, TemplateMode mode, String suffix, int order) {
        ClassLoaderTemplateResolver resolver =
                new ClassLoaderTemplateResolver(MailTemplateEngines.class.getClassLoader());
        resolver.setPrefix(location);
        resolver.setTemplateMode(mode);
        resolver.setResolvablePatterns(Set.of("*" + suffix));
        resolver.setCharacterEncoding("UTF-8");
        resolver.setCacheable(true);
        resolver.setOrder(order);
        return resolver;
    }
}
