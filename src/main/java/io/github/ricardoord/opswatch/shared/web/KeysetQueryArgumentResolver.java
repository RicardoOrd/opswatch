package io.github.ricardoord.opswatch.shared.web;

import org.jspecify.annotations.Nullable;
import org.springframework.core.MethodParameter;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;

/**
 * Resolves {@link KeysetQuery} parameters with the same {@code limit} and the same errors as
 * {@link CursorQueryArgumentResolver}: a {@code limit} out of range or a cursor that was not written here is
 * {@code 400 invalid-parameter}, never silently corrected.
 */
public class KeysetQueryArgumentResolver implements HandlerMethodArgumentResolver {

    @Override
    public boolean supportsParameter(MethodParameter parameter) {
        return parameter.getParameterType() == KeysetQuery.class;
    }

    @Override
    public KeysetQuery resolveArgument(
            MethodParameter parameter,
            @Nullable ModelAndViewContainer mavContainer,
            NativeWebRequest webRequest,
            @Nullable WebDataBinderFactory binderFactory) {
        String cursor = webRequest.getParameter("cursor");
        Keyset after = cursor == null ? null : KeysetCursor.decode(cursor.strip());
        return new KeysetQuery(CursorQueryArgumentResolver.limit(webRequest.getParameter("limit")), after);
    }
}
