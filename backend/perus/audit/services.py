def record(access, action, obj=None, data=None):
    from .models import AuditEvent

    return AuditEvent.objects.create(
        business=access.business,
        membership=access.membership,
        device=access.device,
        actor=access.actor_label[:160],
        action=action,
        object_type=obj._meta.label if obj is not None else "",
        object_id=str(obj.pk) if obj is not None else "",
        data=data or {},
    )
